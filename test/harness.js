import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLmStudioClient } from "../src/lmstudio-client.js";
import { registerTools } from "../src/tools.js";

/**
 * Starts a stand-in for LM Studio's HTTP server. `handle(request, body, response)` answers each
 * request; every request is recorded with its parsed JSON body.
 */
export async function startFakeLmStudio(handle) {
  const requests = [];
  const httpServer = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push({ method: request.method, url: request.url, body });
    handle(request, body, response);
  });
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address();
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => {
      httpServer.closeAllConnections();
      return new Promise((resolve) => httpServer.close(resolve));
    },
  };
}

export function sendJson(response, status, payload) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(payload));
}

export function completion({ content, finishReason = "stop", model = "some/model", completionTokens = 5 }) {
  return {
    model,
    choices: [{ message: { role: "assistant", content }, finish_reason: finishReason }],
    usage: { completion_tokens: completionTokens },
  };
}

/** Connects an MCP client to a server carrying the LM Studio tools. */
export async function connectTools({ baseUrl, defaultModel, timeoutMs = 5_000 }) {
  const server = new McpServer({ name: "lmstudio-test", version: "0.0.0" });
  registerTools(server, { client: createLmStudioClient({ baseUrl, timeoutMs }), defaultModel });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  return {
    callTool: (name, args = {}, options) => client.callTool({ name, arguments: args }, undefined, options),
    close: () => client.close(),
  };
}

export function texts(result) {
  return result.content.map((block) => block.text);
}
