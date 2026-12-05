import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { connectTools, sendJson, startFakeLmStudio, texts } from "./harness.js";

const INSTALLED_MODELS = {
  data: [
    { id: "big/chat", type: "llm", state: "loaded", max_context_length: 131072, loaded_context_length: 8192 },
    { id: "small/vision", type: "vlm", state: "not-loaded", max_context_length: 32768 },
    { id: "nomic-embed", type: "embeddings", state: "not-loaded", max_context_length: 2048 },
  ],
};

describe("list_local_models", () => {
  let lmStudio;
  let tools;

  async function setUp(handle, options = {}) {
    lmStudio = await startFakeLmStudio(handle);
    tools = await connectTools({ baseUrl: lmStudio.baseUrl, ...options });
  }

  afterEach(async () => {
    await tools?.close();
    await lmStudio?.close();
    tools = lmStudio = undefined;
  });

  test("reads LM Studio's native model list, beside the OpenAI-compatible base URL", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, INSTALLED_MODELS));

    await tools.callTool("list_local_models");

    assert.equal(lmStudio.requests[0].url, "/api/v0/models");
  });

  test("lists chat models with load state and context size, leaving out embedding models", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, INSTALLED_MODELS), { defaultModel: "big/chat" });

    const [listing] = texts(await tools.callTool("list_local_models"));

    assert.deepEqual(listing.split("\n"), [
      "Default: big/chat.",
      "- big/chat: loaded, context 8192 tokens (model supports 131072)",
      "- small/vision: not loaded; a request to it loads it first if LM Studio's just-in-time loading is on, " +
        "which can take a minute (model supports 32768 tokens)",
    ]);
  });

  test("names the loaded model as the default when none is configured", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, INSTALLED_MODELS));

    const [listing] = texts(await tools.callTool("list_local_models"));

    assert.match(listing, /^Default: whichever model LM Studio has loaded\./);
  });

  test("says so when no chat model is installed", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, { data: [INSTALLED_MODELS.data[2]] }));

    const result = await tools.callTool("list_local_models");

    assert.deepEqual(texts(result), ["No chat models are installed in LM Studio."]);
  });

  test("reports LM Studio errors as tool errors", async () => {
    await setUp((_req, _body, res) => sendJson(res, 500, { error: "boom" }));

    const result = await tools.callTool("list_local_models");

    assert.equal(result.isError, true);
    assert.deepEqual(texts(result), ["LM Studio error 500: boom"]);
  });
});
