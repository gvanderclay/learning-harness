import { timingSafeEqual } from "node:crypto";
import swagger from "@fastify/swagger";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import {
  AbortedSchema,
  AllowedFoldersSchema,
  AllowedFoldersUpdateSchema,
  type AllowedFoldersWire,
  CommandSchema,
  CourseAttemptParamsSchema,
  CourseAttemptResultSchema,
  CourseClaimSchema,
  CourseEvidenceSchema,
  CourseFinishSchema,
  CourseLessonDetailSchema,
  CourseLessonParamsSchema,
  CourseListSchema,
  CoursePageSchema,
  CourseParamsSchema,
  CourseRemovalConfirmationSchema,
  CourseRemovalResultSchema,
  CourseRetakeSchema,
  CourseStartSchema,
  CreatedSchema,
  CreateLearningSchema,
  HealthSchema,
  LabsSchema,
  MistralKeySchema,
  ModelCatalogRefreshRequestSchema,
  ModelCatalogRefreshResultSchema,
  ModelChoicesSchema,
  ModelsSettingsSchema,
  PdfModelCancelSchema,
  PdfModelSchema,
  PdfModelStartSchema,
  PrepareCourseRemovalSchema,
  ProblemSchema,
  ReceiptSchema,
  RemoveCourseSchema,
  ReviewCommandSchema,
  ReviewInboxSchema,
  ReviewOutcomeSchema,
  SessionParamsSchema,
  SnapshotSchema,
  StreamEventSchema,
  schemas,
} from "@learning-harness/contract";
import {
  endClaudeCodeProcesses,
  ModelSettingsError,
} from "@learning-harness/models";
import { ReviewError } from "@learning-harness/review";
import {
  CourseLessonBoundError,
  CourseRemovalError,
  LessonMaterialError,
  SessionAccessError,
  SessionNotFoundError,
  type Sessions,
} from "@learning-harness/session";
import {
  describeFolders,
  type FolderSettings,
} from "@learning-harness/sources";
import Fastify, { type FastifyInstance } from "fastify";
import { type Static, type TSchema, Type } from "typebox";
import { commandFromWire, isSessionId } from "./boundary.ts";
import { streamFeed } from "./stream.ts";

function ref<S extends TSchema>(schema: S) {
  if (!("$id" in schema) || typeof schema.$id !== "string") {
    throw new Error("A route schema needs a string $id.");
  }
  return Type.Unsafe<Static<S>>({ $ref: schema.$id });
}
const failureResponses = {
  400: ref(ProblemSchema),
  401: ref(ProblemSchema),
  404: ref(ProblemSchema),
  409: ref(ProblemSchema),
  422: ref(ProblemSchema),
  500: ref(ProblemSchema),
  503: ref(ProblemSchema),
};

const accessProblems = {
  "attempt-busy": {
    code: "busy",
    message:
      "A tutor turn is still active. Wait for it to finish or stop it before finishing the lesson.",
    status: 409,
  },
  "claim-not-available": {
    code: "claim-not-available",
    message: "A current attempt already owns this lesson's progress.",
    status: 409,
  },
  "corrupt-record": {
    code: "corrupt-record",
    message: "The session record is corrupt.",
    status: 422,
  },
  "course-attempt": {
    code: "busy",
    message: "Course lesson attempts cannot be deleted.",
    status: 409,
  },
  "finished-attempt": {
    code: "finished-attempt",
    message:
      "This lesson attempt is finished and cannot be changed. Open its result or take the lesson again.",
    status: 409,
  },
  "id-reused": {
    code: "id-reused",
    message: "This creation id already names a different session.",
    status: 409,
  },
  "invalid-lab": {
    code: "invalid",
    message: "The lab path is not allowed.",
    status: 400,
  },
  "missing-lab": {
    code: "missing",
    message: "The lab or its spec does not exist.",
    status: 404,
  },
  "stale-attempt": {
    code: "stale-attempt",
    message:
      "This lesson attempt or course build changed. Reload before trying again.",
    status: 409,
  },
  "stale-build": {
    code: "stale-build",
    message: "This course was rebuilt. Reload before changing Already known.",
    status: 409,
  },
  "stale-course": {
    code: "stale-course",
    message: "The course changed. Reopen the course before trying again.",
    status: 409,
  },
  "store-unavailable": {
    code: "store-unavailable",
    message: "The session store is unavailable. Reopen before retrying.",
    status: 503,
  },
  "unsupported-record": {
    code: "unsupported-record",
    message: "The session record version is not supported.",
    status: 422,
  },
} as const;

const courseRemovalProblems = {
  "course-busy":
    "Course work is active. Let the tutor, build or other course request finish, then reopen the course.",
  "course-layout":
    "The course or one of its record owners could not be verified. No unverified files were removed.",
  "course-recovery":
    "The result could not be confirmed. Reopen the backend and check the saved course before trying again.",
  "course-referenced":
    "Saved Practice or Review still refers to this course. Removal would break those links, so the course was not changed.",
  "stale-confirmation":
    "The confirmation expired, was already used, or no longer matches saved course data. Reopen the course and confirm again.",
  "stale-course": accessProblems["stale-course"].message,
} as const satisfies Record<CourseRemovalError["code"], string>;

function allowedFolders(settings: FolderSettings): AllowedFoldersWire {
  return {
    folders: settings.folders.map(({ path, status }) => ({ path, status })),
    ...(settings.problem === undefined ? {} : { problem: settings.problem }),
  };
}

export async function createServer(input: {
  readonly sessions?: Sessions;
  readonly bearerToken: string;
  readonly keepAliveMs?: number;
  readonly mechanics?: "choice" | "recall";
}): Promise<FastifyInstance> {
  if (input.bearerToken.length === 0) {
    throw new Error("The launch bearer token must not be empty.");
  }
  const keepAliveMs = input.keepAliveMs ?? 15_000;
  if (!(Number.isFinite(keepAliveMs) && keepAliveMs > 0)) {
    throw new Error("The keep-alive interval must be positive.");
  }
  const app = Fastify({
    ajv: {
      customOptions: {
        coerceTypes: false,
        removeAdditional: false,
        useDefaults: false,
      },
    },
  }).withTypeProvider<TypeBoxTypeProvider>();
  for (const schema of schemas()) {
    app.addSchema(schema);
  }
  await app.register(swagger, {
    openapi: {
      components: {
        securitySchemes: { bearerAuth: { scheme: "bearer", type: "http" } },
      },
      info: { title: "learning-harness", version: "1.0.0" },
      openapi: "3.1.0",
      security: [{ bearerAuth: [] }],
    },
    refResolver: {
      buildLocalReference: (json, _base, _fragment, index) =>
        typeof json.$id === "string" ? json.$id : `def-${index}`,
    },
  });
  const expected = Buffer.from(`Bearer ${input.bearerToken}`);
  let closing = false;
  app.addHook("onRequest", async (request, reply) => {
    if (request.routeOptions.url === "/health") {
      return;
    }
    const given = Buffer.from(request.headers.authorization ?? "");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      await reply.code(401).send({
        code: "unauthorized",
        message: "A valid launch token is required.",
      });
      return;
    }
    if (!input.sessions || closing) {
      await reply.code(503).send({
        code: "store-unavailable",
        message: "The backend is not ready.",
      });
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ModelSettingsError) {
      return reply.code(400).send({ code: "invalid", message: error.message });
    }
    if (error instanceof ReviewError) {
      const status = {
        conflict: 409,
        invalid: 400,
        missing: 404,
        unavailable: 503,
      } as const;
      const message = {
        conflict:
          "This review changed, is not due, or this command id was used differently. Reload Review before continuing.",
        invalid:
          "Only a completed choice diagnostic or check can be saved, with a valid choice answer.",
        missing: "The saved question or review attempt does not exist.",
        unavailable:
          "Review or its source is unavailable. Reload Review to reopen saved state before retrying.",
      };
      return reply.code(status[error.reason]).send({
        code: {
          conflict: "busy",
          invalid: "invalid",
          missing: "missing",
          unavailable: "store-unavailable",
        }[error.reason],
        message: message[error.reason],
      });
    }
    if (error instanceof SessionNotFoundError) {
      return reply
        .code(404)
        .send({ code: "missing", message: "The session does not exist." });
    }
    if (error instanceof CourseRemovalError) {
      return reply.code(error.code === "course-recovery" ? 503 : 409).send({
        code: error.code,
        message: courseRemovalProblems[error.code],
      });
    }
    if (error instanceof SessionAccessError) {
      const { status, ...problem } = accessProblems[error.reason];
      return reply.code(status).send(problem);
    }
    if (
      error instanceof Error &&
      "statusCode" in error &&
      (error.statusCode === 400 ||
        error.statusCode === 413 ||
        error.statusCode === 415)
    ) {
      return reply.code(400).send({
        code: "invalid",
        message: "The request structure is invalid.",
      });
    }
    return reply.code(500).send({
      code: "internal",
      message: "An unexpected backend error occurred.",
    });
  });
  app.get(
    "/health",
    {
      schema: {
        operationId: "health",
        response: { 200: ref(HealthSchema), 503: ref(HealthSchema) },
        security: [],
      },
    },
    (_request, reply) => {
      const ready = input.sessions !== undefined && !closing;
      reply.code(ready ? 200 : 503);
      return { ready };
    }
  );
  const streams = new Set<() => void>();
  app.addHook("preClose", async () => {
    closing = true;
    for (const stop of streams) {
      stop();
    }
    await endClaudeCodeProcesses();
    await input.sessions?.close();
  });
  registerRoutes(
    app,
    input.sessions,
    streams,
    keepAliveMs,
    input.mechanics ?? "choice"
  );
  return app;
}

function registerRoutes(
  app: FastifyInstance,
  sessions: Sessions | undefined,
  streams: Set<() => void>,
  keepAliveMs: number,
  mechanics: "choice" | "recall"
): void {
  const routes = app.withTypeProvider<TypeBoxTypeProvider>();
  function readySessions(): Sessions {
    if (!sessions) {
      throw new Error("The readiness hook refused this request.");
    }
    return sessions;
  }
  async function sessionFor(id: string) {
    if (!isSessionId(id)) {
      throw new Error("The parameter schema refused this identifier.");
    }
    return await readySessions().open(id);
  }
  routes.get(
    "/v1/review",
    {
      schema: {
        operationId: "listReview",
        response: { ...failureResponses, 200: ref(ReviewInboxSchema) },
      },
    },
    () => readySessions().reviewInbox()
  );
  routes.post(
    "/v1/review/commands",
    {
      schema: {
        body: ref(ReviewCommandSchema),
        operationId: "reviewCommand",
        response: { ...failureResponses, 200: ref(ReviewOutcomeSchema) },
      },
    },
    async (request, reply) => {
      // Only public projections leave the domain. Failed/uncertain commits never reveal.
      try {
        return await readySessions().review(request.body);
      } catch (error) {
        if (error instanceof ReviewError) {
          throw error;
        }
        return reply.code(503).send({
          code: "store-unavailable",
          message:
            "Saving Review failed. Reload Review to reopen saved state, then retry the same action.",
        });
      }
    }
  );
  routes.get(
    "/v1/labs",
    {
      schema: {
        operationId: "listLabs",
        response: { ...failureResponses, 200: ref(LabsSchema) },
      },
    },
    async () => ({
      config: { mechanics, storeId: readySessions().storeId },
      labs: await readySessions().list(),
      ...(await readySessions().listLearning()),
    })
  );
  routes.get(
    "/v1/courses",
    {
      schema: {
        operationId: "listCourses",
        response: { ...failureResponses, 200: ref(CourseListSchema) },
      },
    },
    () => readySessions().listCourses()
  );
  routes.get(
    "/v1/courses/:course",
    {
      schema: {
        operationId: "openCourse",
        params: ref(CourseParamsSchema),
        response: { ...failureResponses, 200: ref(CoursePageSchema) },
      },
    },
    async (request, reply) => {
      const page = await readySessions().coursePage(request.params.course);
      if (!page) {
        return reply.code(404).send({
          code: "missing",
          message: "The course does not exist.",
        });
      }
      return page;
    }
  );
  routes.post(
    "/v1/courses/:course/prepare-removal",
    {
      schema: {
        body: ref(PrepareCourseRemovalSchema),
        operationId: "prepareCourseRemoval",
        params: ref(CourseParamsSchema),
        response: {
          ...failureResponses,
          200: ref(CourseRemovalConfirmationSchema),
        },
      },
    },
    async (request, reply) => {
      const prepared = await readySessions().prepareCourseRemoval(
        request.params.course,
        request.body.action,
        request.body.courseVersion
      );
      return (
        prepared ??
        reply.code(404).send({
          code: "missing",
          message: "The course does not exist.",
        })
      );
    }
  );
  routes.post(
    "/v1/courses/:course/remove",
    {
      schema: {
        body: ref(RemoveCourseSchema),
        operationId: "removeCourse",
        params: ref(CourseParamsSchema),
        response: { ...failureResponses, 200: ref(CourseRemovalResultSchema) },
      },
    },
    (request) =>
      readySessions().removeCourse(
        request.params.course,
        request.body.action,
        request.body.confirmation
      )
  );
  routes.get(
    "/v1/courses/:course/lessons/:lesson",
    {
      schema: {
        operationId: "openCourseLesson",
        params: ref(CourseLessonParamsSchema),
        response: { ...failureResponses, 200: ref(CourseLessonDetailSchema) },
      },
    },
    async (request, reply) => {
      const lesson = await readySessions().courseLesson(
        request.params.course,
        request.params.lesson
      );
      if (!lesson) {
        return reply.code(404).send({
          code: "missing",
          message: "The lesson does not exist.",
        });
      }
      return lesson;
    }
  );
  routes.get(
    "/v1/courses/:course/lessons/:lesson/evidence",
    {
      schema: {
        operationId: "readCourseOutcomeEvidence",
        params: ref(CourseLessonParamsSchema),
        response: { ...failureResponses, 200: ref(CourseEvidenceSchema) },
      },
    },
    async (request, reply) => {
      const evidence = await readySessions().courseEvidence(
        request.params.course,
        request.params.lesson
      );
      if (!evidence) {
        return reply.code(404).send({
          code: "missing",
          message: "The lesson attempt does not exist.",
        });
      }
      return evidence;
    }
  );
  routes.post(
    "/v1/courses/:course/lessons/:lesson/attempt",
    {
      schema: {
        body: ref(CourseStartSchema),
        operationId: "attemptCourseLesson",
        params: ref(CourseLessonParamsSchema),
        response: { ...failureResponses, 200: ref(CreatedSchema) },
      },
    },
    async (request, reply) => {
      let session: Awaited<ReturnType<Sessions["attemptCourseLesson"]>>;
      try {
        session = await readySessions().attemptCourseLesson(
          request.params.course,
          request.params.lesson,
          request.body.courseVersion
        );
      } catch (error) {
        if (
          error instanceof CourseLessonBoundError ||
          error instanceof LessonMaterialError
        ) {
          return reply
            .code(422)
            .send({ code: "invalid", message: error.message });
        }
        throw error;
      }
      if (!session) {
        return reply.code(404).send({
          code: "missing",
          message: "The course or lesson does not exist.",
        });
      }
      return { id: session.id };
    }
  );
  routes.post(
    "/v1/courses/:course/lessons/:lesson/claim",
    {
      schema: {
        body: ref(CourseClaimSchema),
        operationId: "setCourseLessonClaim",
        params: ref(CourseLessonParamsSchema),
        response: { ...failureResponses, 200: ref(CourseLessonDetailSchema) },
      },
    },
    async (request, reply) => {
      const { course, lesson } = request.params;
      const detail = await readySessions().setCourseLessonClaim(
        course,
        lesson,
        request.body
      );
      if (!detail) {
        return reply.code(404).send({
          code: "missing",
          message: "The course or lesson does not exist.",
        });
      }
      return detail;
    }
  );
  routes.post(
    "/v1/courses/:course/lessons/:lesson/finish",
    {
      schema: {
        body: ref(CourseFinishSchema),
        operationId: "finishCourseLesson",
        params: ref(CourseLessonParamsSchema),
        response: { ...failureResponses, 200: ref(CourseAttemptResultSchema) },
      },
    },
    async (request, reply) => {
      const { course, lesson } = request.params;
      const { session, expectedRevision } = request.body;
      if (isSessionId(session)) {
        const result = await readySessions().finishCourseLesson(
          course,
          lesson,
          session,
          expectedRevision
        );
        if (result) {
          return result;
        }
      }
      return reply.code(404).send({
        code: "missing",
        message: "The lesson attempt does not exist.",
      });
    }
  );
  routes.post(
    "/v1/courses/:course/lessons/:lesson/retake",
    {
      schema: {
        body: ref(CourseRetakeSchema),
        operationId: "retakeCourseLesson",
        params: ref(CourseLessonParamsSchema),
        response: { ...failureResponses, 200: ref(CreatedSchema) },
      },
    },
    async (request, reply) => {
      const { course, lesson } = request.params;
      const { session } = request.body;
      if (isSessionId(session)) {
        const id = await readySessions().retakeCourseLesson(
          course,
          lesson,
          session
        );
        if (id) {
          return { id };
        }
      }
      return reply.code(404).send({
        code: "missing",
        message: "The lesson attempt does not exist.",
      });
    }
  );
  routes.get(
    "/v1/courses/:course/lessons/:lesson/attempts/:session/result",
    {
      schema: {
        operationId: "readCourseAttemptResult",
        params: ref(CourseAttemptParamsSchema),
        response: { ...failureResponses, 200: ref(CourseAttemptResultSchema) },
      },
    },
    async (request, reply) => {
      const { course, lesson, session } = request.params;
      if (isSessionId(session)) {
        const result = await readySessions().courseAttemptResult(
          course,
          lesson,
          session
        );
        if (result) {
          return result;
        }
      }
      return reply.code(404).send({
        code: "missing",
        message: "The lesson result does not exist.",
      });
    }
  );
  routes.get(
    "/v1/settings/allowed-folders",
    {
      schema: {
        operationId: "getAllowedFolders",
        response: { ...failureResponses, 200: ref(AllowedFoldersSchema) },
      },
    },
    async () => {
      const { sources } = readySessions();
      return allowedFolders(
        describeFolders(await sources.folders.read(), sources.protection)
      );
    }
  );
  routes.put(
    "/v1/settings/allowed-folders",
    {
      schema: {
        body: ref(AllowedFoldersUpdateSchema),
        operationId: "setAllowedFolders",
        response: { ...failureResponses, 200: ref(AllowedFoldersSchema) },
      },
    },
    async (request, reply) => {
      const { sources } = readySessions();
      const saved = await sources.folders.write(request.body);
      if (!saved.ok) {
        return reply.code(400).send({
          code: "invalid",
          message: "Allowed folders must be absolute paths.",
        });
      }
      return allowedFolders(describeFolders(saved, sources.protection));
    }
  );
  const modelSettings = () => {
    const settings = readySessions().modelSettings;
    if (!settings) {
      throw new ModelSettingsError(
        "Models settings are unavailable in this backend."
      );
    }
    return settings;
  };
  routes.get(
    "/v1/settings/models",
    {
      schema: {
        operationId: "getModelsSettings",
        response: { ...failureResponses, 200: ref(ModelsSettingsSchema) },
      },
    },
    () => modelSettings().describe()
  );
  routes.put(
    "/v1/settings/models",
    {
      schema: {
        body: ref(ModelChoicesSchema),
        operationId: "setModelsSettings",
        response: { ...failureResponses, 200: ref(ModelsSettingsSchema) },
      },
    },
    (request) => modelSettings().save(request.body)
  );
  routes.post(
    "/v1/settings/models/refresh",
    {
      schema: {
        body: ref(ModelCatalogRefreshRequestSchema),
        operationId: "refreshModelCatalog",
        response: {
          ...failureResponses,
          200: ref(ModelCatalogRefreshResultSchema),
        },
      },
    },
    (request) => modelSettings().refreshCatalog(request.body.force)
  );
  routes.put(
    "/v1/settings/models/mistral-key",
    {
      schema: {
        body: ref(MistralKeySchema),
        operationId: "setMistralKey",
        response: { ...failureResponses, 200: ref(ModelsSettingsSchema) },
      },
    },
    (request) => modelSettings().setMistralKey(request.body.key)
  );
  routes.delete(
    "/v1/settings/models/mistral-key",
    {
      schema: {
        operationId: "removeMistralKey",
        response: { ...failureResponses, 200: ref(ModelsSettingsSchema) },
      },
    },
    () => modelSettings().removeMistralKey()
  );
  routes.get(
    "/v1/settings/pdf-model",
    {
      schema: {
        operationId: "getPdfModel",
        response: { ...failureResponses, 200: ref(PdfModelSchema) },
      },
    },
    () => readySessions().pdfModel.status()
  );
  routes.post(
    "/v1/settings/pdf-model",
    {
      schema: {
        body: ref(PdfModelStartSchema),
        operationId: "startPdfModel",
        response: { ...failureResponses, 202: ref(PdfModelSchema) },
      },
    },
    async (request, reply) => {
      const service = readySessions().pdfModel;
      const outcome = service.start(request.body);
      if (outcome.kind === "accepted") {
        return await reply.code(202).send(service.current());
      }
      if (outcome.kind === "invalid") {
        return reply.code(400).send({
          code: "invalid",
          message: "Only the displayed pinned PDF model may be downloaded.",
        });
      }
      return reply.code(409).send({
        code: outcome.kind === "id-reused" ? "id-reused" : "busy",
        message:
          "Another model operation owns this backend. Refresh its status.",
      });
    }
  );
  routes.post(
    "/v1/settings/pdf-model/cancel",
    {
      schema: {
        body: ref(PdfModelCancelSchema),
        operationId: "cancelPdfModel",
        response: { ...failureResponses, 202: ref(PdfModelSchema) },
      },
    },
    async (request, reply) => {
      const service = readySessions().pdfModel;
      if (!service.cancel(request.body.id)) {
        return reply.code(409).send({
          code: "busy",
          message: "That download is no longer active. Refresh its status.",
        });
      }
      return await reply.code(202).send(service.current());
    }
  );
  routes.post(
    "/v1/learning-sessions",
    {
      schema: {
        body: ref(CreateLearningSchema),
        operationId: "createLearningSession",
        response: { ...failureResponses, 201: ref(CreatedSchema) },
      },
    },
    async (request, reply) => {
      const { practiceFrom, ...input } = request.body;
      if (practiceFrom !== undefined && !isSessionId(practiceFrom)) {
        return reply
          .code(400)
          .send({ code: "invalid", message: "Invalid source session." });
      }
      const session = await readySessions().createLearning({
        ...input,
        ...(practiceFrom ? { practiceFrom } : {}),
      });
      return reply.code(201).send({ id: session.id });
    }
  );
  routes.get(
    "/v1/sessions/:id",
    {
      schema: {
        operationId: "openSession",
        params: ref(SessionParamsSchema),
        response: { ...failureResponses, 200: ref(SnapshotSchema) },
      },
    },
    async (request) => {
      const feed = await (await sessionFor(request.params.id)).watch();
      try {
        for await (const event of feed.events) {
          if (event.type === "snapshot") {
            return event.snapshot;
          }
          throw new Error("The first feed event must be a snapshot.");
        }
        throw new Error("The session feed ended before its snapshot.");
      } finally {
        feed.close();
      }
    }
  );
  routes.post(
    "/v1/sessions/:id/commands",
    {
      schema: {
        body: ref(CommandSchema),
        operationId: "submitCommand",
        params: ref(SessionParamsSchema),
        response: { ...failureResponses, 202: ref(ReceiptSchema) },
      },
    },
    async (request, reply) => {
      const command = commandFromWire(request.body);
      if (!command) {
        return reply.code(400).send({
          code: "invalid",
          message: "The command identifiers are invalid.",
        });
      }
      const outcome = await (await sessionFor(request.params.id)).submit(
        command
      );
      if (outcome.kind === "accepted") {
        return reply.code(202).send(outcome.receipt);
      }
      const missing = outcome.reason === "unknown-question";
      return reply.code(missing ? 404 : 409).send({
        code: missing ? "missing" : outcome.reason,
        message: missing
          ? "The question does not exist."
          : "The command conflicts with the session state.",
      });
    }
  );
  // Checking the exact command is inert: unlike replaying POST /commands it cannot start a turn.
  routes.post(
    "/v1/sessions/:id/commands/check",
    {
      schema: {
        body: ref(CommandSchema),
        operationId: "checkCommand",
        params: ref(SessionParamsSchema),
        response: {
          ...failureResponses,
          200: Type.Object({ accepted: Type.Boolean() }),
        },
      },
    },
    async (request, reply) => {
      const command = commandFromWire(request.body);
      if (!command) {
        return reply.code(400).send({
          code: "invalid",
          message: "The command identifiers are invalid.",
        });
      }
      const receipt = await (await sessionFor(request.params.id)).commandStatus(
        command
      );
      if (receipt === "id-reused") {
        return reply.code(409).send({
          code: "id-reused",
          message: "The command id names a different payload.",
        });
      }
      return { accepted: receipt !== null };
    }
  );
  routes.delete(
    "/v1/sessions/:id",
    {
      schema: {
        operationId: "deleteSession",
        params: ref(SessionParamsSchema),
        response: { ...failureResponses, 200: ref(AbortedSchema) },
      },
    },
    async (request) => {
      const { id } = request.params;
      if (!isSessionId(id)) {
        throw new Error("The parameter schema refused this identifier.");
      }
      // Deletion must not require opening/repairing a record that already lists.
      await readySessions().delete(id);
      return { accepted: true as const };
    }
  );
  routes.post(
    "/v1/sessions/:id/abort",
    {
      schema: {
        operationId: "abortSession",
        params: ref(SessionParamsSchema),
        response: { ...failureResponses, 202: ref(AbortedSchema) },
      },
    },
    async (request, reply) => {
      await (await sessionFor(request.params.id)).abort();
      return reply.code(202).send({ accepted: true });
    }
  );
  routes.get(
    "/v1/sessions/:id/events",
    {
      schema: {
        operationId: "streamEvents",
        params: ref(SessionParamsSchema),
        response: {
          ...failureResponses,
          200: {
            content: {
              "text/event-stream": { schema: ref(StreamEventSchema) },
            },
            description:
              "Replacement snapshot, lifecycle initialization, then live events.",
          },
        },
      },
    },
    async (request, reply) => {
      const feed = await (await sessionFor(request.params.id)).watch();
      reply.hijack();
      reply.raw.writeHead(200, {
        "cache-control": "no-cache",
        connection: "keep-alive",
        "content-type": "text/event-stream",
        "x-content-type-options": "nosniff",
      });
      reply.raw.flushHeaders();
      await streamFeed({ feed, keepAliveMs, response: reply.raw, streams });
    }
  );
}
