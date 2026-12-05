#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createLmStudioClient } from "./src/lmstudio-client.js";
import { registerTools } from "./src/tools.js";

const DEFAULT_TIMEOUT_MS = 300_000;

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

const client = createLmStudioClient({
  baseUrl: process.env.LMSTUDIO_BASE_URL || "http://localhost:1234/v1",
  timeoutMs: positiveIntegerFromEnv("LMSTUDIO_TIMEOUT_MS", DEFAULT_TIMEOUT_MS),
});

const server = new McpServer({ name: "lmstudio", version });
registerTools(server, { client, defaultModel: process.env.LMSTUDIO_DEFAULT_MODEL || undefined });
await server.connect(new StdioServerTransport());

function positiveIntegerFromEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer number of milliseconds, got "${raw}"`);
  }
  return value;
}
