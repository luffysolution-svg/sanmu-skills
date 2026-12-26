import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  API_FIELDS,
  API_PORTAL_URLS,
  CHANNELS,
  CHANNEL_BY_FIELD,
  CONFIG_GROUPS,
  CREDENTIAL_ENV_NAMES,
  DEFAULT_SETTINGS,
  SANMU_VERSION,
  SECRET_ENV_NAMES,
  STAGE_LABELS,
  cleanSecretInput,
  maskCredentialValue
} from "../../src/shared/contracts.mjs";
import { ERROR_CODES, SanmuError, formatMcpErrorEnvelope } from "../../src/shared/errors.mjs";
import {
  computePaperKey,
  normalizeDoi,
  normalizeUserTags,
  generateCitations
} from "../../src/mcp/paper-identity.mjs";

test("shared contracts expose complete, aligned channel and credential metadata", () => {
  assert.match(SANMU_VERSION, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  assert.equal(CHANNELS.length, 9);
  assert.equal(API_FIELDS.length, 9);
  assert.equal(CONFIG_GROUPS.reduce((sum, g) => sum + g.items.length, 0), 9);
  for (const ch of CHANNELS) {
    assert.equal(API_PORTAL_URLS[ch.key], ch.portal);
    for (const field of ch.fields) {
      assert.equal(CHANNEL_BY_FIELD.get(field), ch);
    }
    if (!ch.email) {
      assert.ok(SECRET_ENV_NAMES.has(ch.env[0]), `missing secret env ${ch.env[0]}`);
      assert.ok(SECRET_ENV_NAMES.has(`USER_CONFIG_${ch.env[0]}`));
    }
    for (const envName of ch.env) {
      assert.ok(CREDENTIAL_ENV_NAMES.includes(envName));
    }
  }
  assert.equal(STAGE_LABELS.read, "已精读");
  assert.equal(DEFAULT_SETTINGS.zoteroUrl, "http://127.0.0.1:23119");
});

test("shared secret cleaning and masking normalize whitespace, quotes and Bearer prefix", () => {
  assert.equal(cleanSecretInput(' "Bearer sk-test-1234567890" '), "sk-test-1234567890");
  assert.equal(cleanSecretInput("  ab cd\tef  ", true), "abcdef");
  assert.equal(maskCredentialValue("sk-1234567890"), "sk-••••••90");
  assert.equal(maskCredentialValue("short"), "••••••••");
  assert.equal(maskCredentialValue("researcher@example.org", true), "re•••@example.org");
});

test("SanmuError preserves legacy execution_failed code while attaching structured kind and retryable", () => {
  const err = new SanmuError("secret=TOPSECRET failed", {
    kind: ERROR_CODES.LOCK_BUSY,
    retryable: true,
    runId: "run-1",
    exitCode: 2
  });
  const env = formatMcpErrorEnvelope(err, (s) => String(s).replace("TOPSECRET", "[REDACTED]"));
  assert.equal(env.code, "execution_failed");
  assert.equal(env.kind, "lock_busy");
  assert.equal(env.retryable, true);
  assert.equal(env.runId, "run-1");
  assert.equal(env.exitCode, 2);
  assert.equal(env.message, "secret=[REDACTED] failed");

  const plain = formatMcpErrorEnvelope(new Error("plain boom"));
  assert.deepEqual(plain, { code: "execution_failed", message: "plain boom" });
});

test("pure paper-identity module can be unit tested directly without booting MCP", () => {
  assert.equal(normalizeDoi("https://doi.org/10.1038/S41586-021-03819-2."), "10.1038/s41586-021-03819-2");
  const p = {
    title: "Single-atom catalyst for H2 evolution",
    year: 2025,
    authors: [{ name: "Alice Lin" }],
    identifiers: { doi: ["10.1038/s41586-021-03819-2"] }
  };
  assert.equal(computePaperKey(p), "doi:10.1038/s41586-021-03819-2");
  assert.deepEqual(normalizeUserTags("a, b，a; c"), ["a", "b", "c"]);
  const cites = generateCitations([p]);
  assert.match(cites.bibtex, /@article\{/);
  assert.match(cites.gbt7714, /Single-atom catalyst/);
});

test("runtime.mjs and dsh-plugin.mjs stay aligned with shared channel credentials", () => {
  const runtimeSrc = readFileSync(new URL("../../scripts/runtime.mjs", import.meta.url), "utf8");
  const dshSrc = readFileSync(new URL("../../distribution/zcode/sanmu-paper-search/scripts/dsh-plugin.mjs", import.meta.url), "utf8");
  for (const ch of CHANNELS) {
    for (const field of ch.fields) {
      assert.ok(runtimeSrc.includes(`"${field}"`), `runtime.mjs missing credential field ${field}`);
    }
    for (const envName of ch.env) {
      assert.ok(runtimeSrc.includes(`"${envName}"`), `runtime.mjs missing env ${envName}`);
      assert.ok(dshSrc.includes(`'${envName}'`), `dsh-plugin.mjs missing forwarded env ${envName}`);
    }
    assert.ok(dshSrc.includes(`'USER_CONFIG_${ch.env[0]}'`), `dsh-plugin.mjs missing USER_CONFIG_${ch.env[0]}`);
  }
});
