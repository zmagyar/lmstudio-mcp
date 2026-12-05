import { z } from "zod";
import { LmStudioError } from "./lmstudio-client.js";

const DEFAULT_TEMPERATURE = 0.4;
const DEFAULT_MAX_TOKENS = 2000;
const CHAT_MODEL_TYPES = new Set(["llm", "vlm"]);

/** Registers the LM Studio tools. `defaultModel` is optional: without it, LM Studio's loaded model answers. */
export function registerTools(server, { client, defaultModel }) {
  const defaultModelText = defaultModel ?? "whichever model LM Studio has loaded";

  server.registerTool(
    "ask_local_model",
    {
      title: "Ask local model",
      description:
        "Delegate a simple, self-contained task to a local model running in LM Studio. " +
        "Good for mechanical work: summarizing text/logs, reformatting, drafting boilerplate, " +
        "simple code transforms, generating test data, first-pass explanations. " +
        "The local model is cheaper but less capable than Claude and its context window is limited " +
        "(list_local_models shows each loaded model's size) — include only the excerpt needed, not whole files, " +
        "and review the output before using it. " +
        "Do not use for tasks requiring deep reasoning, cross-file context, or high correctness stakes.",
      inputSchema: {
        prompt: z.string().describe("The full task prompt, self-contained with all needed context"),
        system: z.string().optional().describe("Optional system prompt to steer the model"),
        model: z
          .string()
          .optional()
          .describe(`LM Studio model id (see list_local_models). Defaults to ${defaultModelText}.`),
        temperature: z
          .number()
          .min(0)
          .max(2)
          .optional()
          .describe(`Sampling temperature, default ${DEFAULT_TEMPERATURE}`),
        max_tokens: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(`Response token cap, default ${DEFAULT_MAX_TOKENS}`),
      },
    },
    (args, { signal }) => askLocalModel(client, { ...args, model: args.model ?? defaultModel }, signal)
  );

  server.registerTool(
    "list_local_models",
    {
      title: "List local models",
      description:
        "List the chat models installed in LM Studio with their load state and context size, " +
        "to pick one for ask_local_model and size the excerpt to fit.",
    },
    ({ signal }) => listLocalModels(client, defaultModelText, signal)
  );
}

async function askLocalModel(client, { prompt, system, model, temperature, max_tokens }, signal) {
  const maxTokens = max_tokens ?? DEFAULT_MAX_TOKENS;
  const messages = system
    ? [{ role: "system", content: system }, { role: "user", content: prompt }]
    : [{ role: "user", content: prompt }];
  try {
    const completion = await client.chat({
      model,
      messages,
      temperature: temperature ?? DEFAULT_TEMPERATURE,
      maxTokens,
      signal,
    });
    return completionResult(completion, maxTokens);
  } catch (error) {
    if (!(error instanceof LmStudioError)) throw error;
    return errorResult(model ? error.message : withNoModelHint(error));
  }
}

function completionResult(completion, maxTokens) {
  const meta = textBlock(
    `[model: ${completion.model}, finish: ${completion.finishReason}, ` +
      `completion tokens: ${completion.completionTokens ?? "?"}]`
  );
  const truncated = completion.finishReason === "length";

  if (!completion.text) {
    const reason = truncated
      ? `The model spent its whole ${maxTokens}-token budget without answering, probably on reasoning. ` +
        "Raise max_tokens or narrow the task."
      : "The model returned an empty answer.";
    return { content: [textBlock(reason), meta], isError: true };
  }

  const content = [textBlock(completion.text)];
  if (truncated) {
    content.push(
      textBlock(`Warning: the answer was cut off at the ${maxTokens}-token limit. Raise max_tokens for the rest.`)
    );
  }
  content.push(meta);
  return { content };
}

/** A rejected request with no model named usually means LM Studio had none loaded to fall back on. */
function withNoModelHint(error) {
  if (!error.status || error.status >= 500) return error.message;
  return (
    `${error.message}\nNo model was named, so LM Studio tried its loaded model. ` +
    "Load a model in LM Studio, pass `model` (see list_local_models), or set LMSTUDIO_DEFAULT_MODEL."
  );
}

async function listLocalModels(client, defaultModelText, signal) {
  let models;
  try {
    models = await client.listModels({ signal });
  } catch (error) {
    if (!(error instanceof LmStudioError)) throw error;
    return errorResult(error.message);
  }

  const chatModels = models.filter((model) => CHAT_MODEL_TYPES.has(model.type));
  if (chatModels.length === 0) return { content: [textBlock("No chat models are installed in LM Studio.")] };

  const lines = chatModels.map(describeModel);
  return { content: [textBlock([`Default: ${defaultModelText}.`, ...lines].join("\n"))] };
}

function describeModel(model) {
  if (model.loaded) {
    return `- ${model.id}: loaded, context ${model.loadedContextLength} tokens (model supports ${model.maxContextLength})`;
  }
  return (
    `- ${model.id}: not loaded; a request to it loads it first if LM Studio's just-in-time loading is on, ` +
    `which can take a minute (model supports ${model.maxContextLength} tokens)`
  );
}

function textBlock(text) {
  return { type: "text", text };
}

function errorResult(message) {
  return { content: [textBlock(message)], isError: true };
}
