import { timingSafeEqual } from "node:crypto";
import swagger from "@fastify/swagger";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify, { type FastifyInstance } from "fastify";
import { Type } from "typebox";
import {
  type AnswerRequest,
  type SendMessageRequest,
  type StreamEvent,
  sharedSchemas,
} from "./schemas.ts";
import { Session, type SessionOptions } from "./session.ts";
import { isValidSessionId } from "./store.ts";

export interface ServerOptions {
  session: SessionOptions;
  token: string;
}

const BEARER = "Bearer ";
const ref = (id: string) => Type.Ref(id);
const SessionParams = Type.Object({
  sessionId: Type.String({ pattern: "^[A-Za-z0-9_-]{1,100}$" }),
});
const QuestionParams = Type.Object({
  sessionId: Type.String({ pattern: "^[A-Za-z0-9_-]{1,100}$" }),
  toolCallId: Type.String(),
});

/** Builds the server and listens on 127.0.0.1 only. Port 0 picks a free port. */
export async function startServer(
  options: ServerOptions & { port: number }
): Promise<FastifyInstance> {
  const app = await buildServer(options);
  await app.listen({ host: "127.0.0.1", port: options.port });
  return app;
}

export async function buildServer(
  options: ServerOptions
): Promise<FastifyInstance> {
  const app = Fastify().withTypeProvider<TypeBoxTypeProvider>();
  for (const schema of sharedSchemas) {
    app.addSchema(schema);
  }
  await app.register(swagger, {
    openapi: {
      components: {
        securitySchemes: {
          bearerAuth: { scheme: "bearer", type: "http" },
        },
      },
      info: { title: "learning-harness spike", version: "0.0.0" },
      openapi: "3.1.0",
      security: [{ bearerAuth: [] }],
    },
    refResolver: {
      buildLocalReference: (json, _baseUri, _fragment, i) =>
        typeof json.$id === "string" ? json.$id : `def-${i}`,
    },
  });

  const expected = Buffer.from(options.token);
  app.addHook("onRequest", async (request, reply) => {
    const header = request.headers.authorization ?? "";
    const given = Buffer.from(header.slice(BEARER.length));
    if (
      !header.startsWith(BEARER) ||
      given.length !== expected.length ||
      !timingSafeEqual(given, expected)
    ) {
      await reply.code(401).send({ error: "unauthorized" });
    }
  });

  // Readiness probe for `just spike-app`: 200 only from this server with this launch's token.
  app.get(
    "/health",
    {
      schema: {
        operationId: "health",
        response: { 200: ref("Health"), 401: ref("ErrorBody") },
      },
    },
    () => ({ ok: true })
  );

  const sessions = new Map<string, Session>();
  const sessionFor = async (id: string): Promise<Session> => {
    if (!isValidSessionId(id)) {
      throw new Error(`invalid session id: ${id}`);
    }
    let session = sessions.get(id);
    if (!session) {
      session = new Session(id, options.session);
      sessions.set(id, session);
    }
    await session.load();
    return session;
  };

  app.post(
    "/sessions/:sessionId/messages",
    {
      schema: {
        body: ref("SendMessageRequest"),
        operationId: "sendMessage",
        params: SessionParams,
        response: {
          202: ref("SendMessageAccepted"),
          401: ref("ErrorBody"),
          409: ref("ErrorBody"),
        },
      },
    },
    async (request, reply) => {
      const session = await sessionFor(request.params.sessionId);
      if (session.busy) {
        return reply.code(409).send({ error: "a turn is already running" });
      }
      if (session.pendingQuestions().length > 0) {
        return reply
          .code(409)
          .send({ error: "answer the open question first" });
      }
      session.send((request.body as SendMessageRequest).text);
      return reply.code(202).send({ accepted: true });
    }
  );

  app.post(
    "/sessions/:sessionId/questions/:toolCallId/answer",
    {
      schema: {
        body: ref("AnswerRequest"),
        description:
          "Answers an open quiz. The answer is saved to the session record, then sent on as the quiz call's tool result, which starts the next turn.",
        operationId: "answerQuestion",
        params: QuestionParams,
        response: {
          200: ref("AnswerResult"),
          400: ref("ErrorBody"),
          401: ref("ErrorBody"),
          404: ref("ErrorBody"),
          409: ref("ErrorBody"),
        },
      },
    },
    async (request, reply) => {
      const session = await sessionFor(request.params.sessionId);
      const outcome = await session.answer(
        request.params.toolCallId,
        request.body as AnswerRequest
      );
      if (outcome.status !== 200) {
        return reply.code(outcome.status).send({ error: outcome.error });
      }
      return reply.code(200).send({
        correct: outcome.answer.correct,
        correctValues: outcome.question.correctValues,
        explanation: outcome.question.explanation,
      });
    }
  );

  app.get(
    "/sessions/:sessionId/events",
    {
      schema: {
        operationId: "streamEvents",
        params: SessionParams,
        response: {
          200: {
            content: {
              "text/event-stream": { schema: ref("StreamEvent") },
            },
            description: "Server-sent events; each data line is a StreamEvent.",
          },
          401: ref("ErrorBody"),
        },
      },
    },
    async (request, reply) => {
      const session = await sessionFor(request.params.sessionId);
      reply.hijack();
      reply.raw.writeHead(200, {
        "cache-control": "no-cache",
        connection: "keep-alive",
        "content-type": "text/event-stream",
      });
      reply.raw.write(": connected\n\n");
      const listener = (event: StreamEvent) => {
        reply.raw.write(
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
        );
      };
      session.events.on("event", listener);
      // A question still open (from an earlier connection or run) is sent again.
      if (!session.busy) {
        for (const question of session.pendingQuestions()) {
          listener(Session.questionEvent(question));
        }
      }
      request.raw.on("close", () => {
        session.events.off("event", listener);
      });
    }
  );

  return app;
}
