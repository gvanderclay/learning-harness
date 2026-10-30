import { timingSafeEqual } from "node:crypto";
import swagger from "@fastify/swagger";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify, { type FastifyInstance } from "fastify";
import { Type } from "typebox";
import {
  type SendMessageRequest,
  type StreamEvent,
  sharedSchemas,
} from "./schemas.ts";
import { Session, type SessionOptions } from "./session.ts";

export interface ServerOptions {
  session: SessionOptions;
  token: string;
}

const BEARER = "Bearer ";
const ref = (id: string) => Type.Ref(id);
const SessionParams = Type.Object({ sessionId: Type.String() });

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
  const sessionFor = (id: string): Session => {
    let session = sessions.get(id);
    if (!session) {
      session = new Session(options.session);
      sessions.set(id, session);
    }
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
      const session = sessionFor(request.params.sessionId);
      if (session.busy) {
        return reply.code(409).send({ error: "a turn is already running" });
      }
      session.send((request.body as SendMessageRequest).text);
      return reply.code(202).send({ accepted: true });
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
    (request, reply) => {
      const session = sessionFor(request.params.sessionId);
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
      request.raw.on("close", () => {
        session.events.off("event", listener);
      });
    }
  );

  return app;
}
