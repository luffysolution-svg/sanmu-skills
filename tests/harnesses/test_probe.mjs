import test from "node:test";
import assert from "node:assert/strict";
import { probe } from "./probe_contracts.mjs";

test("probes require inputs, make at most one GET and never print credentials or responses", async () => {
  const env = { SCIVERSE_API_KEY: "PRIVATE", MINERU_API_TOKEN: "PRIVATE", EASYSCHOLAR_SECRET_KEY: "PRIVATE" };
  let count = 0;
  const request = async (url, options) => {
    count++;
    assert.equal(options.redirect, "error");
    assert.equal(options.body, undefined);
    return Response.json({ fields: ["PRIVATE"] });
  };
  assert.equal((await probe("mineru", env, request)).status, "missing_input");
  assert.equal(count, 0);
  assert.deepEqual(await probe("sciverse", env, request), { name: "sciverse", status: "ok", http: 200 });
  assert.equal(count, 1);
  assert.equal((await probe("semantic", env, request)).status, "unexpected_schema");
  const failure = await probe("easyscholar", env, async url => { throw new Error(url); });
  assert.equal(failure.status, "unavailable");
  assert.doesNotMatch(JSON.stringify(failure), /PRIVATE/);
});
