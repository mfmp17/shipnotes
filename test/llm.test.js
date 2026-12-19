import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseRewritePayload,
  rewriteWithClaude,
  describeLlmError,
  hasApiKey,
  Anthropic,
} from "../src/llm.js";

const groups = {
  breaking: [],
  features: [{ text: "Add CSV export", hash: "abc1234", author: "Ada", date: "2026-12-19" }],
  fixes: [{ text: "Handle timeouts", hash: "def5678", author: "Ada", date: "2026-12-19" }],
  improvements: [],
  internal: [{ text: "Bump deps", hash: "aaa1111" }],
};

test("hasApiKey reads the environment flag", () => {
  assert.equal(hasApiKey({}), false);
  assert.equal(hasApiKey({ ANTHROPIC_API_KEY: "" }), false);
  assert.equal(hasApiKey({ ANTHROPIC_API_KEY: "sk-test" }), true);
});

test("parseRewritePayload accepts a well-formed object", () => {
  const parsed = parseRewritePayload(JSON.stringify({
    breaking: [],
    features: [{ hash: "abc1234", text: "Export reports as CSV." }],
    fixes: [],
    improvements: [],
  }));
  assert.equal(parsed.features[0].text, "Export reports as CSV.");
});

test("parseRewritePayload rejects invalid JSON and bad shapes", () => {
  assert.throws(() => parseRewritePayload("not json"), /invalid JSON/);
  assert.throws(() => parseRewritePayload("[]"), /must be an object/);
  assert.throws(() => parseRewritePayload(JSON.stringify({ features: "nope" })), /must be an array/);
  assert.throws(
    () => parseRewritePayload(JSON.stringify({ features: [{ hash: "abc1234" }] })),
    /invalid entry/,
  );
});

test("rewriteWithClaude maps rewritten text back onto original metadata", async () => {
  const client = {
    messages: {
      create: async () => ({
        stop_reason: "end_turn",
        content: [{
          type: "text",
          text: JSON.stringify({
            breaking: [],
            features: [{ hash: "abc1234", text: "Export reports as CSV." }],
            fixes: [{ hash: "def5678", text: "Requests no longer hang when a server times out." }],
            improvements: [],
          }),
        }],
      }),
    },
  };
  const out = await rewriteWithClaude(groups, { client, model: "claude-test" });
  assert.equal(out.features[0].text, "Export reports as CSV.");
  assert.equal(out.features[0].author, "Ada");
  assert.equal(out.fixes[0].hash, "def5678");
  assert.equal(out.internal[0].text, "Bump deps");
});

test("rewriteWithClaude throws on refusal, truncation, and empty content", async () => {
  await assert.rejects(
    () => rewriteWithClaude(groups, { client: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } }),
    /declined/,
  );
  await assert.rejects(
    () => rewriteWithClaude(groups, { client: { messages: { create: async () => ({ stop_reason: "max_tokens", content: [{ type: "text", text: "{}" }] }) } } }),
    /truncated/,
  );
  await assert.rejects(
    () => rewriteWithClaude(groups, { client: { messages: { create: async () => ({ stop_reason: "end_turn", content: [] }) } } }),
    /No text content/,
  );
});

test("describeLlmError classifies auth, rate-limit, timeout, and overload failures", () => {
  const auth = Object.create(Anthropic.AuthenticationError.prototype);
  auth.message = "nope";
  assert.equal(describeLlmError(auth), "invalid ANTHROPIC_API_KEY");

  const rate = Object.create(Anthropic.RateLimitError.prototype);
  rate.headers = { get: (k) => (k === "retry-after" ? "12" : null) };
  assert.equal(describeLlmError(rate), "rate limited (retry after 12s)");

  const timeout = Object.create(Anthropic.APIConnectionTimeoutError.prototype);
  assert.equal(describeLlmError(timeout), "API timeout");

  const conn = Object.create(Anthropic.APIConnectionError.prototype);
  assert.equal(describeLlmError(conn), "API connection error");

  const overloaded = Object.create(Anthropic.APIError.prototype);
  overloaded.status = 529;
  assert.equal(describeLlmError(overloaded), "API overloaded");

  assert.equal(describeLlmError(new Error("boom\nstack")), "boom");
});
