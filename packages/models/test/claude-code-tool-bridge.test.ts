// Adapted from LearnHarness cb25c8e, tests/claude-code-tool-bridge.test.ts (AGPL-3.0).

/**
 * Claude Code MCP tool bridge (src/agent/claude-code/tool-bridge.ts).
 *
 * A real MCP SDK client talks to the bridge over loopback HTTP, the same way
 * the claude CLI does, so listing, auth, pending calls and their results
 * are all exercised end to end.
 */
import assert from "node:assert/strict";
import { connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import test from "node:test";
import type { Tool, ToolResultMessage } from "@earendil-works/pi-ai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Type } from "typebox";
import {
  BRIDGE_SERVER_NAME,
  createToolBridge,
  type ToolBridge,
  toolNameFromMcp,
} from "../src/claude-code/tool-bridge.ts";
import { clientTransport, required } from "./claude-code-support.ts";

const pattern1 = /cancelled B/u;
const pattern2 = /tool bridge closed/u;
const pattern3 = /^http:\/\/127\.0\.0\.1:\d+\/mcp$/u;
const pattern4 = /^Bearer [0-9a-f]{64}$/u;
const pattern5 = /claudecode\/toolUseId/u;
const pattern6 = /claudecode\/toolUseId/u;

const READ_TOOL: Tool = {
  description: "Read a file",
  name: "read",
  parameters: Type.Object({ path: Type.String() }),
};
const SCREENSHOT_TOOL: Tool = {
  description: "Capture the screen",
  name: "screenshot",
  parameters: Type.Object({}),
};

interface BridgeServerConfig {
  headers: { Authorization: string };
  type: string;
  url: string;
}

function getServerConfig(bridge: ToolBridge): BridgeServerConfig {
  const config = JSON.parse(bridge.mcpConfig) as {
    mcpServers: Record<string, BridgeServerConfig>;
  };
  const server = config.mcpServers[BRIDGE_SERVER_NAME];
  assert.ok(server);
  return server;
}

async function connectClient(
  bridge: ToolBridge,
  authorization = getServerConfig(bridge).headers.Authorization
): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(
    new URL(getServerConfig(bridge).url),
    {
      requestInit: { headers: { Authorization: authorization } },
    }
  );
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientTransport(transport));

  return client;
}

function toolResult(
  content: ToolResultMessage["content"],
  isError = false
): ToolResultMessage {
  return {
    content,
    isError,
    role: "toolResult",
    timestamp: 0,
    toolCallId: "call-1",
    toolName: "read",
  };
}

test("a throwing MCP close still closes the HTTP listening port", {
  timeout: 5000,
}, async (t) => {
  const bridge = await createToolBridge([READ_TOOL]);
  const { url } = getServerConfig(bridge);
  const failure = new Error("MCP close failed");
  const close = t.mock.method(Server.prototype, "close", () =>
    Promise.reject(failure)
  );
  t.after(async () => {
    close.mock.restore();
    await bridge.close().catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ERR_SERVER_NOT_RUNNING") {
        throw error;
      }
    });
  });
  await assert.rejects(bridge.close(), (error) => error === failure);
  close.mock.restore();
  await assert.rejects(
    fetch(url),
    "HTTP port must close even when MCP close rejects"
  );
});

test("lists exactly the given tools with their JSON schemas", async (t) => {
  const bridge = await createToolBridge([READ_TOOL, SCREENSHOT_TOOL]);
  t.after(() => bridge.close());
  const client = await connectClient(bridge);
  t.after(() => client.close());

  const { tools } = await client.listTools();

  assert.deepEqual(
    tools.map((tool) => ({
      description: tool.description,
      inputSchema: tool.inputSchema,
      name: tool.name,
    })),
    [
      {
        description: "Read a file",
        inputSchema: JSON.parse(JSON.stringify(READ_TOOL.parameters)),
        name: "read",
      },
      {
        description: "Capture the screen",
        inputSchema: JSON.parse(JSON.stringify(SCREENSHOT_TOOL.parameters)),
        name: "screenshot",
      },
    ]
  );

  assert.deepEqual(bridge.allowedTools, [
    "mcp__learnharness__read",
    "mcp__learnharness__screenshot",
  ]);
});

test("rejects requests without the bearer token", async (t) => {
  const bridge = await createToolBridge([READ_TOOL]);
  t.after(() => bridge.close());

  await assert.rejects(
    connectClient(bridge, "Bearer wrong"),
    (error: { code?: number }) => error.code === 401
  );
  const response = await fetch(getServerConfig(bridge).url, {
    body: "{}",
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  assert.equal(response.status, 401);
});

test("binds 127.0.0.1", async (t) => {
  const bridge = await createToolBridge([READ_TOOL]);
  t.after(() => bridge.close());

  const url = new URL(getServerConfig(bridge).url);
  assert.equal(url.hostname, "127.0.0.1");

  const externalAddress = Object.values(networkInterfaces())
    .flat()
    .find(
      (address) => address && !address.internal && address.family === "IPv4"
    );

  if (!externalAddress) {
    t.diagnostic(
      "no non-loopback IPv4 interface; skipped external connect check"
    );
    return;
  }

  await assert.rejects(
    new Promise((resolve, reject) => {
      const socket = connect(Number(url.port), externalAddress.address, () =>
        resolve(socket.end())
      );
      socket.once("error", reject);
    }),
    { code: "ECONNREFUSED" }
  );
});

test("tools/call stays pending until resolved and returns its text and image content", async (t) => {
  const bridge = await createToolBridge([READ_TOOL]);
  t.after(() => bridge.close());
  const client = await connectClient(bridge);
  t.after(() => client.close());

  let settled = false;
  const pending = client
    .callTool({
      _meta: { "claudecode/toolUseId": "call-1" },
      arguments: { path: "notes.md" },
      name: "read",
    })
    .finally(() => {
      settled = true;
    });

  const [call] = await bridge.waitForToolCalls(1);
  assert.ok(call);
  assert.deepEqual(call, {
    arguments: { path: "notes.md" },
    id: "call-1",
    name: "read",
  });
  assert.deepEqual(bridge.getPendingToolCalls(), [call]);

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(settled, false);

  bridge.resolveToolCall(
    call,
    toolResult([
      { text: "# Notes", type: "text" },
      { data: "AAAA", mimeType: "image/png", type: "image" },
    ])
  );

  const result = await pending;
  assert.deepEqual(result.content, [
    { text: "# Notes", type: "text" },
    { data: "AAAA", mimeType: "image/png", type: "image" },
  ]);
  assert.notEqual(result.isError, true);
  assert.deepEqual(bridge.getPendingToolCalls(), []);
});

test("individual MCP cancellation removes only that request and leaves the other request resolvable", async (t) => {
  let acknowledgeCancel!: () => void;
  const cancelled = new Promise<void>((resolve) => {
    acknowledgeCancel = resolve;
  });
  const cancellations: string[] = [];
  const bridge = await createToolBridge([READ_TOOL], {
    onCall() {
      /* Intentionally empty fixture callback. */
    },
    onCancel(call) {
      cancellations.push(call.id);
      acknowledgeCancel();
    },
    onError(error) {
      throw error;
    },
  });
  t.after(() => bridge.close());
  const client = await connectClient(bridge);
  t.after(() => client.close());
  const first = client.callTool({
    _meta: { "claudecode/toolUseId": "call-a" },
    arguments: { path: "a" },
    name: "read",
  });
  const controller = new AbortController();
  const second = client.callTool(
    {
      _meta: { "claudecode/toolUseId": "call-b" },
      arguments: { path: "b" },
      name: "read",
    },
    undefined,
    { signal: controller.signal }
  );
  const rejected = assert.rejects(second, pattern1);
  await bridge.waitForToolCalls(2);
  controller.abort("cancelled B");
  await cancelled;
  await rejected;
  assert.deepEqual(cancellations, ["call-b"]);
  const pending = bridge.getPendingToolCalls();
  assert.deepEqual(
    pending.map((call) => call.id),
    ["call-a"]
  );
  bridge.resolveToolCall(
    required(pending[0]),
    toolResult([{ text: "A", type: "text" }])
  );
  assert.deepEqual((await first).content, [{ text: "A", type: "text" }]);
  assert.deepEqual(bridge.getPendingToolCalls(), []);
});

test("waitForToolCalls resolves once that many calls are pending, in arrival order", async (t) => {
  const bridge = await createToolBridge([READ_TOOL, SCREENSHOT_TOOL]);
  t.after(() => bridge.close());
  const client = await connectClient(bridge);
  t.after(() => client.close());

  let waited = false;
  const waiting = bridge.waitForToolCalls(2).finally(() => {
    waited = true;
  });

  client
    .callTool({
      _meta: { "claudecode/toolUseId": "call-1" },
      arguments: { path: "a.md" },
      name: "read",
    })
    .catch(() => {
      /* Bridge closure rejects the held fixture call. */
    });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(waited, false);

  client
    .callTool({
      _meta: { "claudecode/toolUseId": "call-2" },
      arguments: {},
      name: "screenshot",
    })
    .catch(() => {
      /* Bridge closure rejects the held fixture call. */
    });

  assert.deepEqual(await waiting, [
    { arguments: { path: "a.md" }, id: "call-1", name: "read" },
    { arguments: {}, id: "call-2", name: "screenshot" },
  ]);
});

test("isError result becomes MCP isError true", async (t) => {
  const bridge = await createToolBridge([READ_TOOL]);
  t.after(() => bridge.close());
  const client = await connectClient(bridge);
  t.after(() => client.close());

  const pending = client.callTool({
    _meta: { "claudecode/toolUseId": "call-1" },
    arguments: { path: "missing.md" },
    name: "read",
  });
  const [call] = await bridge.waitForToolCalls(1);
  assert.ok(call);

  bridge.resolveToolCall(
    call,
    toolResult([{ text: "ENOENT", type: "text" }], true)
  );

  const result = await pending;
  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ text: "ENOENT", type: "text" }]);
});

test("close fails pending calls and frees the port", async () => {
  const bridge = await createToolBridge([READ_TOOL]);
  const port = Number(new URL(getServerConfig(bridge).url).port);
  const client = await connectClient(bridge);
  const pending = client.callTool({
    _meta: { "claudecode/toolUseId": "call-1" },
    arguments: { path: "notes.md" },
    name: "read",
  });
  await bridge.waitForToolCalls(1);

  await bridge.close();

  await assert.rejects(pending);
  assert.deepEqual(bridge.getPendingToolCalls(), []);
  await client.close();

  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", resolve);
  });
  await new Promise((resolve) => probe.close(resolve));
});

test("close rejects consumers still waiting for tool calls", {
  timeout: 1000,
}, async () => {
  const bridge = await createToolBridge([READ_TOOL]);
  const waiting = bridge.waitForToolCalls(1);

  await bridge.close();
  await assert.rejects(waiting, pattern2);
});

test('mcpConfig is {"mcpServers":{"learnharness":{"type":"http","url":...,"headers":{"Authorization":"Bearer ..."}}}}', async (t) => {
  const bridge = await createToolBridge([READ_TOOL]);
  t.after(() => bridge.close());

  const config = JSON.parse(bridge.mcpConfig) as {
    mcpServers: Record<string, unknown>;
  };
  assert.deepEqual(Object.keys(config.mcpServers), ["learnharness"]);

  const server = getServerConfig(bridge);
  assert.deepEqual(Object.keys(server).sort(), ["headers", "type", "url"]);
  assert.equal(server.type, "http");
  assert.match(server.url, pattern3);
  assert.match(server.headers.Authorization, pattern4);
});

test("missing and reused Claude tool IDs are rejected rather than matched by arguments", async (t) => {
  const failures: string[] = [];
  const bridge = await createToolBridge([READ_TOOL], {
    onCall: () => {
      /* Intentionally empty fixture callback. */
    },
    onError: (error) => failures.push(error.message),
  });
  t.after(() => bridge.close());
  const client = await connectClient(bridge);
  t.after(() => client.close());
  await assert.rejects(
    client.callTool({ arguments: { path: "a" }, name: "read" }),
    pattern5
  );
  assert.deepEqual(bridge.getPendingToolCalls(), []);
  const params = {
    _meta: { "claudecode/toolUseId": "same-id" },
    arguments: { path: "a" },
    name: "read",
  };
  const first = client.callTool(params);
  const [call] = await bridge.waitForToolCalls(1);
  assert.ok(call);
  bridge.resolveToolCall(call, toolResult([{ text: "first", type: "text" }]));
  await first;
  await assert.rejects(client.callTool(params), pattern6);
  assert.deepEqual(bridge.getPendingToolCalls(), []);
  assert.equal(failures.length, 2);
});

test("toolNameFromMcp strips the bridge prefix", () => {
  assert.equal(toolNameFromMcp("mcp__learnharness__read"), "read");
  assert.equal(toolNameFromMcp("read"), "read");
});
