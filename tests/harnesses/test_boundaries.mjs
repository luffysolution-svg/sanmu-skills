import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const url = path => new URL(path, root).href;

test("CLI and MCP can load runtime modules without reverse or host imports", async t => {
  const dir = await mkdtemp(join(tmpdir(), "sanmu-imports-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { SANMU_PLUGIN_ROOT: fileURLToPath(root), SANMU_WORKSPACE_ROOT: dir, SANMU_DATA_DIR: dir };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }

  // Observe actual resolution, including the MCP server's optional file URLs.
  // The DSH adapter receives services at apply() and runs MCP in a child process.
  const allowed = new Map([
    [url("scripts/sanmu.mjs"), ["scripts/runtime.mjs"]],
    [url("scripts/mcp-server.mjs"), ["scripts/runtime.mjs", "scripts/zotero-tools.mjs"]],
    [url("scripts/runtime.mjs"), []],
    [url("scripts/panel-server.mjs"), []],
    [url("scripts/zotero-tools.mjs"), []],
    [url("distribution/zcode/sanmu-paper-search/scripts/dsh-plugin.mjs"), []],
  ]);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const result = next(specifier, context);
      const dependencies = allowed.get(context.parentURL);
      if (dependencies && !result.url.startsWith("node:")) {
        assert.ok(dependencies.some(path => url(path) === result.url),
          `Unexpected startup dependency: ${context.parentURL} → ${result.url}`);
      }
      return result;
    }
  });
  try {
    for (const entry of allowed.keys()) await import(entry);
  } finally {
    hooks.deregister();
  }
});

test("runtime and brand generation do not depend on a maintainer checkout", async () => {
  for (const path of ["scripts/mcp-server.mjs", "scripts/generate_brand_assets.py"]) {
    const source = await readFile(new URL(path, root), "utf8");
    assert.equal(source.match(/wusen-skills|[A-Z]:[\\/]个人知识库/i)?.[0], undefined, path);
  }
});
