#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE_URL = process.env.LMSTUDIO_BASE_URL ?? "http://localhost:1234/v1";
const DEFAULT_MODEL = process.env.LMSTUDIO_DEFAULT_MODEL ?? "openai/gpt-oss-120b";

const server = new McpServer({ name: "lmstudio", version: "1.0.0" });

server.registerTool(
  "ask_local_model",
  {
    title: "Ask local model",
    description:
      "Delegate a simple, self-contained task to a local model running in LM Studio. " +
      "Good for mechanical work: summarizing text/logs, reformatting, drafting boilerplate, " +
      "simple code transforms, generating test data, first-pass explanations. " +
      "The local model is cheaper but less capable than Claude and has a small context window — " +
      "include only the excerpt needed, not whole files, and review the output before using it. " +
      "Do not use for tasks requiring deep reasoning, cross-file context, or high correctness stakes.",
    inputSchema: {
      prompt: z.string().describe("The full task prompt, self-contained with all needed context"),
      system: z.string().optional().describe("Optional system prompt to steer the model"),
      model: z
        .string()
        .optional()
        .describe(
          `LM Studio model id (see list_local_models). Defaults to ${DEFAULT_MODEL}. ` +
            "Use gemma-4-typescript-coder for TypeScript codegen tasks."
        ),
      temperature: z.number().min(0).max(2).optional().describe("Sampling temperature, default 0.4"),
      max_tokens: z.number().int().positive().optional().describe("Response token cap, default 2000"),
    },
  },
  async ({ prompt, system, model, temperature, max_tokens }) => {
    const messages = [];
    if (system) messages.push({ role: "system", content: system });
    messages.push({ role: "user", content: prompt });

    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: model ?? DEFAULT_MODEL,
        messages,
        temperature: temperature ?? 0.4,
        max_tokens: max_tokens ?? 2000,
        stream: false,
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      return {
        content: [{ type: "text", text: `LM Studio error ${res.status}: ${body}` }],
        isError: true,
      };
    }

    const json = await res.json();
    const choice = json.choices?.[0];
    const text = choice?.message?.content ?? "";
    const meta = `\n\n---\n[model: ${json.model}, finish: ${choice?.finish_reason}, tokens: ${json.usage?.completion_tokens ?? "?"}]`;
    return { content: [{ type: "text", text: text + meta }] };
  }
);

server.registerTool(
  "list_local_models",
  {
    title: "List local models",
    description: "List the models currently available in LM Studio, to pick one for ask_local_model.",
    inputSchema: {},
  },
  async () => {
    const res = await fetch(`${BASE_URL}/models`);
    if (!res.ok) {
      return {
        content: [{ type: "text", text: `LM Studio error ${res.status}: ${await res.text()}` }],
        isError: true,
      };
    }
    const json = await res.json();
    const ids = (json.data ?? []).map((m) => m.id).join("\n");
    return { content: [{ type: "text", text: ids || "No models loaded" }] };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
