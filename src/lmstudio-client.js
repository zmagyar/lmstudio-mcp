/** A failure talking to LM Studio, worded for the agent that called the tool. */
export class LmStudioError extends Error {
  constructor(message, { status } = {}) {
    super(message);
    this.name = "LmStudioError";
    this.status = status;
  }
}

/**
 * HTTP client for LM Studio: chat completions through its OpenAI-compatible API,
 * model listing through its native API, which also reports load state and context size.
 */
export function createLmStudioClient({ baseUrl, timeoutMs }) {
  const nativeApiUrl = `${new URL(baseUrl).origin}/api/v0`;

  async function requestJson(url, init, signal) {
    const deadline = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let response;
    let body;
    try {
      response = await fetch(url, { ...init, signal: combinedSignal });
      body = await response.text();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (deadline.aborted) {
        throw new LmStudioError(`LM Studio did not answer within ${timeoutMs / 1000} s.`);
      }
      throw new LmStudioError(`LM Studio is not reachable at ${baseUrl}. Is its local server running?`);
    }
    if (!response.ok) {
      throw new LmStudioError(`LM Studio error ${response.status}: ${errorMessageFrom(body)}`, {
        status: response.status,
      });
    }
    return JSON.parse(body);
  }

  return {
    /** Runs one chat completion. Leaving `model` undefined lets LM Studio answer with the loaded model. */
    async chat({ model, messages, temperature, maxTokens, signal }) {
      const json = await requestJson(
        `${baseUrl}/chat/completions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // JSON.stringify drops an undefined `model`, which is what selects the loaded model.
          body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: false }),
        },
        signal
      );
      const choice = json.choices?.[0];
      return {
        model: json.model,
        text: choice?.message?.content ?? "",
        finishReason: choice?.finish_reason,
        completionTokens: json.usage?.completion_tokens,
      };
    },

    /** Lists every model LM Studio has installed, loaded or not. */
    async listModels({ signal } = {}) {
      const json = await requestJson(`${nativeApiUrl}/models`, {}, signal);
      return (json.data ?? []).map((model) => ({
        id: model.id,
        type: model.type,
        loaded: model.state === "loaded",
        maxContextLength: model.max_context_length,
        loadedContextLength: model.loaded_context_length,
      }));
    },
  };
}

/** LM Studio reports errors as `{ error: "..." }` or `{ error: { message } }`; fall back to the raw body. */
function errorMessageFrom(body) {
  try {
    const { error } = JSON.parse(body);
    return (typeof error === "string" ? error : error?.message) ?? body;
  } catch {
    return body;
  }
}
