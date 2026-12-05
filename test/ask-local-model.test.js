import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { completion, connectTools, sendJson, startFakeLmStudio, texts } from "./harness.js";

describe("ask_local_model", () => {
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

  test("leaves the model to LM Studio when no default is configured", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, completion({ content: "OK" })));

    await tools.callTool("ask_local_model", { prompt: "hi" });

    assert.equal("model" in lmStudio.requests[0].body, false);
  });

  test("sends the configured default model, and lets an explicit model override it", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, completion({ content: "OK" })), {
      defaultModel: "default/model",
    });

    await tools.callTool("ask_local_model", { prompt: "hi" });
    await tools.callTool("ask_local_model", { prompt: "hi", model: "chosen/model" });

    assert.deepEqual(
      lmStudio.requests.map((request) => request.body.model),
      ["default/model", "chosen/model"]
    );
  });

  test("returns the answer and its metadata as separate blocks", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, completion({ content: "the answer", completionTokens: 7 })));

    const result = await tools.callTool("ask_local_model", { prompt: "hi" });

    assert.equal(result.isError, undefined);
    assert.deepEqual(texts(result), ["the answer", "[model: some/model, finish: stop, completion tokens: 7]"]);
  });

  test("warns when the answer was cut off at the token limit", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, completion({ content: "partial", finishReason: "length" })));

    const result = await tools.callTool("ask_local_model", { prompt: "hi", max_tokens: 50 });

    assert.equal(result.isError, undefined);
    assert.match(texts(result)[1], /cut off at the 50-token limit/);
  });

  test("fails when the token budget ran out before any answer", async () => {
    await setUp((_req, _body, res) => sendJson(res, 200, completion({ content: "", finishReason: "length" })));

    const result = await tools.callTool("ask_local_model", { prompt: "hi", max_tokens: 50 });

    assert.equal(result.isError, true);
    assert.match(texts(result)[0], /whole 50-token budget without answering/);
  });

  test("reports LM Studio's own error message, with a hint when no model was named", async () => {
    await setUp((_req, _body, res) =>
      sendJson(res, 400, { error: { message: "No models loaded.", type: "invalid_request_error" } })
    );

    const result = await tools.callTool("ask_local_model", { prompt: "hi" });

    assert.equal(result.isError, true);
    assert.match(texts(result)[0], /^LM Studio error 400: No models loaded\.\nNo model was named/);
  });

  test("leaves out the no-model hint when a model was named", async () => {
    await setUp((_req, _body, res) => sendJson(res, 400, { error: "request exceeds the available context size" }));

    const result = await tools.callTool("ask_local_model", { prompt: "hi", model: "some/model" });

    assert.deepEqual(texts(result), ["LM Studio error 400: request exceeds the available context size"]);
  });

  test("says when LM Studio is not reachable", async () => {
    await setUp(() => {});
    const { baseUrl } = lmStudio;
    await lmStudio.close();

    const result = await tools.callTool("ask_local_model", { prompt: "hi" });

    assert.equal(result.isError, true);
    assert.equal(texts(result)[0], `LM Studio is not reachable at ${baseUrl}. Is its local server running?`);
  });

  test("gives up when LM Studio takes longer than the timeout", async () => {
    await setUp(() => {}, { timeoutMs: 100 });

    const result = await tools.callTool("ask_local_model", { prompt: "hi" });

    assert.equal(result.isError, true);
    assert.equal(texts(result)[0], "LM Studio did not answer within 0.1 s.");
  });

  test("aborts the LM Studio request when the caller cancels", async () => {
    let requestClosed;
    const closed = new Promise((resolve) => (requestClosed = resolve));
    await setUp((_req, _body, res) => res.on("close", requestClosed));
    const caller = new AbortController();

    const call = tools.callTool("ask_local_model", { prompt: "hi" }, { signal: caller.signal });
    while (lmStudio.requests.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    caller.abort();

    await assert.rejects(call);
    await closed;
  });
});
