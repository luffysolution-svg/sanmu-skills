import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from 'node:child_process';
import { after, test } from "node:test";
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startMcpServer } from "./mcp-driver.mjs";
import { makePanel } from "./panel-harness.mjs";
import { resolveConfigEnvironment } from "../../scripts/runtime.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const serverPath = resolve(here, "../../scripts/mcp-server.mjs");
const root = mkdtempSync(join(tmpdir(), "sanmu-mcp-unit-"));
const plugin = join(root, "plugin");
const data = join(root, "data");
const workspace = join(root, "workspace");
mkdirSync(join(plugin, "scripts"), { recursive: true });
mkdirSync(join(plugin, "assets"), { recursive: true });
mkdirSync(workspace, { recursive: true });
copyFileSync(join(here, "mcp-python-fixture.py"), join(plugin, "scripts/paper_search.py"));
copyFileSync(join(here, "mcp-python-fixture.py"), join(plugin, "scripts/fetch_pdf.py"));
writeFileSync(join(plugin, "assets/panel.html"), "<!doctype html><title>Fixture panel</title>");
const env = {
  SANMU_PLUGIN_ROOT: plugin, SANMU_DATA_DIR: data, SANMU_WORKSPACE_ROOT: workspace,
  USER_CONFIG_ZOTERO_URL: "http://127.0.0.1:1", USER_CONFIG_EXPORT_SUBDIR: "inherited-export",
  USER_CONFIG_EXA_API_KEY: "FAKE_UNIT_USER_KEY", EXA_API_KEY: "FAKE_UNIT_SYSTEM_KEY",
  OPENALEX_EMAIL: "system@example.test", USER_CONFIG_POLITE_EMAIL: "user@example.test"
};
Object.assign(process.env, env);
const originalFetch = globalThis.fetch;
let fetchImpl = async () => { throw new Error("offline fixture"); };
globalThis.fetch = (...args) => fetchImpl(...args);
const {
  handleRequest,
  resolveEnvPath,
  readUserConfigFromEnv,
  resolveHostPaths,
  buildRelationshipGraph
} = await import(pathToFileURL(serverPath).href);
let id = 1;
const call = async (name, args = {}) => (await handleRequest({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name, arguments: args } })).result;
const json = (path, value) => writeFileSync(path, JSON.stringify(value));
const reset = () => {
  rmSync(data, { recursive: true, force: true });
  mkdirSync(join(data, "runs"), { recursive: true });
  fetchImpl = async () => { throw new Error("offline fixture"); };
};
const paper = (doi = "one", title = "Same title") => ({ title, year: 2025, identifiers: { doi: [`10.1234/${doi}`] }, authors: [{ name: "Alice Lee" }], abstract: "Returned abstract" });
const writePdf = (path, text, metadata = '') => {
  const content = `BT /F1 12 Tf 30 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Subject (${metadata}) >>`
  ];
  let pdf = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((obj, idx) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${idx + 1} 0 obj\n${obj}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(path, pdf);
};
const makeRun = (runId = "fixture-run", papers = [paper()], extra = {}) => {
  const dir = join(data, "runs", runId);
  mkdirSync(dir, { recursive: true });
  json(join(dir, "run.json"), { command: "search", status: "success", query: {}, ...extra });
  json(join(dir, "papers.json"), papers);
  return dir;
};
const expectError = (result, pattern) => {
  assert.equal(result.isError, true);
  if (pattern) assert.match(result.content[0].text, pattern);
};
after(() => { globalThis.fetch = originalFetch; rmSync(root, { recursive: true, force: true }); });

// Each invocation uses the real MCP and Python command paths. The builder only
// records its inputs and exits before assembling or writing a user document.
function documentFixture(t, name) {
  const base = join(root, name);
  const scripts = join(base, "plugin/scripts");
  const store = join(base, "data");
  const bin = join(store, "python", process.platform === "win32" ? "Scripts" : "bin");
  mkdirSync(bin, { recursive: true });
  mkdirSync(scripts, { recursive: true });
  const server = join(scripts, "mcp-server.mjs");
  copyFileSync(serverPath, server);
  copyFileSync(join(here, "mcp-python-fixture.py"), join(scripts, "paper_search.py"));
  // Use the real managed-environment constructor. Only installation and interpreter
  // discovery are replaced, so the fixture works offline without creating a venv.
  writeFileSync(join(bin, process.platform === "win32" ? "python.exe" : "python"), "");
  const python = execFileSync("python", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim();
  const runtime = new URL("../../scripts/runtime.mjs", import.meta.url).href;
  writeFileSync(join(scripts, "runtime.mjs"), `
    import { resolvePythonRuntime as probe } from ${JSON.stringify(runtime)};
    export function resolvePythonRuntime(options) {
      return { ...probe({ ...options, probe: () => ({ status: 0, stdout: "3.12.0" }) }), cmd: ${JSON.stringify(python)} };
    }
    export const ensureRuntime = resolvePythonRuntime;
  `);
  const hostModules = join(base, "host-modules");
  const client = startMcpServer(server, { cwd: workspace, env: {
    SANMU_PLUGIN_ROOT: dirname(scripts), SANMU_SKILLS_ROOT: join(base, "skills"), SANMU_DATA_DIR: store,
    SANMU_HOST: "codex", SANMU_WORKSPACE_ROOT: "", SANMU_PANEL_WORKER: "1", SANMU_PYTHON: "",
    NODE_PATH: hostModules, SANMU_DISABLE_SCIVERSE_CRED_FILE: "1", USER_CONFIG_ZOTERO_URL: "http://127.0.0.1:1"
  } });
  t.after(() => client.close());
  function project(label) {
    const cwd = join(base, label);
    const tools = join(cwd, ".agents/skills/sanmu-doc2md/scripts");
    const modules = join(tools, "node_modules");
    mkdirSync(join(modules, "katex"), { recursive: true });
    mkdirSync(join(cwd, "raw"), { recursive: true });
    json(join(modules, "katex/package.json"), {});
    const recorder = `
import json, os, sys
from pathlib import Path
paths = os.environ["PATH"].split(os.pathsep)
out = {"args": sys.argv[1:], "workspace": os.environ.get("SANMU_WORKSPACE_ROOT"),
       "modules": os.environ["NODE_PATH"].split(os.pathsep), "binCount": paths.count(${JSON.stringify(bin)})}
Path(__file__).with_name("received.json").write_text(json.dumps(out), encoding="utf-8")
sys.exit("fixture captured")
`;
    for (const script of ["build_markdown.py", "build_research_document.py"]) writeFileSync(join(tools, script), recorder);
    const request = async (name, args) => (await client.request("tools/call", { name, arguments: args,
      _meta: { "codex/sandbox-state": { sandboxCwd: cwd } } })).result;
    const received = () => JSON.parse(readFileSync(join(tools, "received.json"), "utf8"));
    return { cwd, modules, request, received };
  }
  return { project, store, hostModules };
}

test("document workers rebuild PATH and NODE_PATH per Codex request", async t => {
  const { project, store, hostModules } = documentFixture(t, "environment");
  const a = project("project A");
  const b = project("project B");
  const calls = [];
  for (const entry of [a, b, b, b]) {
    const result = await entry.request("run_doc2md", { mode: "slides", ocrEngine: "existing_raw", existingRawDir: "raw" });
    expectError(result, /fixture captured/);
    calls.push(entry.received());
  }
  assert.deepEqual(calls.map(call => call.binCount), [1, 1, 1, 1]);
  for (const [index, entry] of [a, b, b, b].entries()) {
    assert.equal(calls[index].workspace, entry.cwd);
    assert.deepEqual(calls[index].modules, [entry.modules, join(store, "doc2md-node/node_modules"), hostModules]);
  }
});

test("relative tool paths follow the requesting project and new jobs pin chapter inputs", async t => {
  const { project, store } = documentFixture(t, "tool-paths");
  const a = project("source A");
  const b = project("rebuild B");
  const option = (args, key) => args[args.indexOf(key) + 1];
  json(join(a.cwd, "manifest.json"), {});
  json(join(a.cwd, "chapters.json"), []);
  json(join(b.cwd, "revised.json"), []);
  json(join(b.cwd, "repairs.json"), {});
  json(join(b.cwd, "zotero.json"), []);
  const first = await a.request("search_papers", { query: "first" });
  const merged = await b.request("manage_runs", { operation: "merge",
    runIds: [first.structuredContent.activeRun.runId], zoteroJsonPath: "zotero.json" });
  assert.equal(option(merged.structuredContent.activeRun.run.query.args, "--zotero"), join(b.cwd, "zotero.json"));

  const start = mode => a.request("run_doc2md", { mode, ocrEngine: "existing_raw", existingRawDir: "raw",
    ...(mode === "book" ? { chaptersJsonPath: "chapters.json" } : {}) });
  expectError(await start("book"), /fixture captured/);
  const jobs = join(store, "doc2md-jobs");
  const [jobId] = readdirSync(jobs);
  const meta = join(jobs, jobId, "job-meta.json");
  const original = JSON.parse(readFileSync(meta, "utf8"));
  assert.equal(original.input.chaptersJsonPath, join(a.cwd, "chapters.json"));
  assert.equal(option(a.received().args, "--chapters"), original.input.chaptersJsonPath);
  const rebuild = (id, overrides = {}) => b.request("manage_doc2md", { action: "rebuild", jobId: id, ...overrides });
  expectError(await rebuild(jobId), /fixture captured/);
  assert.equal(option(b.received().args, "--chapters"), original.input.chaptersJsonPath);
  expectError(await rebuild(jobId, { chaptersJsonPath: "revised.json", repairsJsonPath: "repairs.json" }), /fixture captured/);
  assert.equal(option(b.received().args, "--chapters"), join(b.cwd, "revised.json"));
  assert.equal(option(b.received().args, "--repairs"), join(b.cwd, "repairs.json"));
  // Earlier records can contain relative paths. Resolve them at replay time.
  original.input.chaptersJsonPath = "revised.json";
  json(meta, original);
  expectError(await rebuild(jobId), /fixture captured/);
  assert.equal(option(b.received().args, "--chapters"), join(b.cwd, "revised.json"));

  expectError(await start("research"), /fixture captured/);
  const researchId = readdirSync(jobs).find(id => id !== jobId);
  expectError(await rebuild(researchId, { repairsJsonPath: "repairs.json" }), /fixture captured/);
  assert.equal(option(b.received().args, "--repairs"), join(b.cwd, "repairs.json"));
});

test("MCP offline regressions", async (t) => {
  await t.test("stdio survives null/malformed requests and negotiates a supported protocol", async () => {
    reset();
    const client = startMcpServer(serverPath, { env, cwd: workspace });
    try {
      client.child.stdin.write("null\n{broken\n");
      const init = await client.request("initialize", { protocolVersion: "unknown" });
      assert.equal(init.result.protocolVersion, "2025-11-25");
      client.notify("notifications/initialized");
      const list = await client.request("tools/list");
      assert.ok(list.result.tools.find((tool) => tool.name === "search_serper").inputSchema.properties.params);
      assert.equal((await client.request("ping")).result.constructor, Object);
      assert.equal((await client.request("resources/read", { uri: "ui://sanmu-paper-search/panel.html" })).result.contents[0].text.includes("Fixture panel"), true);
    } finally { await client.close(); }
  });

  await t.test("Codex workspace belongs to one request, including legacy RPCs and failures", async () => {
    reset();
    const other = join(root, "other space");
    mkdirSync(other, { recursive: true });
    const client = startMcpServer(serverPath, {
      env: { ...env, SANMU_HOST: "codex", SANMU_WORKSPACE_ROOT: "", SANMU_PANEL_WORKER: "1",
        SANMU_DATA_DIR: data, SANMU_DISABLE_SCIVERSE_CRED_FILE: "1" },
      cwd: workspace
    });
    const request = (meta) => client.request("tools/call", { name: "open_panel", arguments: {}, _meta: meta });
    const settings = (reply) => reply.result.structuredContent.settings;
    const meta = { "codex/sandbox-state": { sandboxCwd: pathToFileURL(other).href } };
    const alternate = { "codex/sandbox-state-meta": { sandboxCwd: other } };
    try {
      const scoped = settings(await request(meta));
      assert.equal(scoped.workspaceRoot, other);
      assert.equal(scoped.resolvedExportDir, join(other, env.USER_CONFIG_EXPORT_SUBDIR));
      assert.equal(existsSync(scoped.resolvedExportDir), false, "opening a panel must not create output directories");
      writeFileSync(join(other, "relative.txt"), "other workspace");
      const relative = await client.request("tools/call", { name: "read_run_file",
        arguments: { relativePath: "relative.txt" }, _meta: alternate });
      assert.equal(relative.result.structuredContent.content, "other workspace");
      assert.equal(settings(await request()).workspaceRoot, workspace);
      const note = await client.request("_set_paper_note_tags", { paperKey: "doi:10.1234/key",
        userTags: ["first", "first"], userNote: " saved ", _meta: alternate });
      assert.equal(settings(note).workspaceRoot, other);
      assert.equal(note.result.content[0].text, "已保存文献标签与随手批注 (doi:10.1234/key)。");
      assert.deepEqual(note.result.structuredContent.updatedNoteTags,
        { paperKey: "doi:10.1234/key", user_tags: ["first"], user_note: "saved" });
      const failed = await client.request("tools/call", { name: "read_run_file", arguments: {
        relativePath: "missing.txt" }, _meta: meta });
      expectError(failed.result);
      assert.equal(settings(await request({ "codex/sandbox-state": { sandboxCwd: "relative" } })).workspaceRoot, workspace);
    } finally { await client.close(); }
  });

  await t.test("legacy and public calls share the queue, redaction and error contract", async () => {
    reset();
    const key = "doi:10.1234/x";
    const other = (method, params) => handleRequest({ jsonrpc: "2.0", id: id++, method, params });
    const [badFile, saved, updated] = await Promise.all([
      call("read_run_file", { relativePath: "missing.txt" }),
      other("_set_paper_note_tags", { paperKey: key, userNote: env.USER_CONFIG_EXA_API_KEY }),
      call("manage_basket", { action: "set_note_tags", paperKey: key, user_tags: ["later"] })
    ]);
    expectError(badFile);
    assert.equal(badFile.structuredContent.error.code, "execution_failed");
    assert.equal(saved.result.structuredContent.updatedNoteTags.user_note, "[REDACTED]");
    assert.equal(updated.structuredContent.evidenceMap[key].user_note, "[REDACTED]");
    assert.deepEqual(updated.structuredContent.evidenceMap[key].user_tags, ["later"]);
    assert.equal((await other("tools/call", { name: "missing" })).error.code, -32601);
    assert.equal((await other("missing", {})).error.code, -32601);
    const badNote = await other("_set_paper_note_tags", { paperKey: " ", userNote: "empty" });
    assert.equal(badNote.result.structuredContent.error.code, "execution_failed");
  });

  await t.test("configuration inherits userConfig and panel overrides without exposing keys", async () => {
    reset();
    const initial = await call("open_panel");
    assert.equal(initial.structuredContent.settings.zoteroUrl, env.USER_CONFIG_ZOTERO_URL);
    assert.equal(initial.structuredContent.settings.exportSubdir, "inherited-export");
    assert.equal(initial.structuredContent.configStatus.exa_api_key.source, "userConfig");
    assert.equal(initial.structuredContent.configStatus.exa_api_key.portalUrl, "https://dashboard.exa.ai/api-keys");
    assert.equal(initial.structuredContent.configStatus.sciverse_api_key.portalUrl, "https://sciverse.space");
    assert.equal(initial.structuredContent.configStatus.mineru_api_token.portalUrl, "https://mineru.net/apiManage/token");
    const saved = await call("save_config", { exaApiKey: "  Bearer FAKE_UNIT_PANEL_KEY \n", politeEmail: "panel@example.test" });
    assert.equal(saved.structuredContent.configStatus.exa_api_key.source, "panel");
    assert.equal(saved.structuredContent.configStatus.exa_api_key.masked, "FAK••••••EY");
    assert.equal(JSON.stringify(saved).includes("FAKE_UNIT_PANEL_KEY"), false);
    const doctor = await call("doctor_status");
    assert.equal(doctor.structuredContent.doctorReport.doctor.emails.OPENALEX_EMAIL, "panel@example.test");
    const cleared = await call("save_config", { clearKeys: ["exaApiKey"] });
    assert.equal(cleared.structuredContent.configStatus.exa_api_key.source, "userConfig");
    assert.equal(readdirSync(data).some((file) => file.endsWith(".tmp")), false);
  });

  await t.test("panel, standalone MCP and CLI agree on credential fields, portals, aliases, masking, proxy and clearing", async () => {
    reset();
    const channels = {
      openalexApiKey: "openalex_api_key", s2ApiKey: "semantic_scholar_api_key", exaApiKey: "exa_api_key",
      serperApiKey: "serper_api_key", easyscholarSecretKey: "easyscholar_secret_key",
      ai4scholarApiKey: "ai4scholar_api_key", sciverseApiKey: "sciverse_api_key", mineruApiToken: "mineru_api_token"
    };
    const patch = Object.fromEntries(Object.keys(channels).map(field => [field, "FAKE_VALUE_" + field]));
    patch.politeEmail = "test@example.org";
    const saved = await call("save_config", { ...patch, easyscholarSecretKey: "  Bearer FAKE_ VALUE_easyscholarSecretKey " });
    const { configStatus, settings } = saved.structuredContent;
    const { API_FIELDS } = makePanel();
    const list = await handleRequest({ jsonrpc: "2.0", id: id++, method: "tools/list" });
    const properties = list.result.tools.find(tool => tool.name === "save_config").inputSchema.properties;
    assert.equal(API_FIELDS.length, 9);
    assert.deepEqual(Object.fromEntries(API_FIELDS.map(({ field, key }) => [field, key])),
      { ...channels, politeEmail: "polite_email" });
    assert.deepEqual(Array.from(API_FIELDS, item => item.key).sort(), Object.keys(settings.apiPortalUrls).sort());
    for (const { field, key, url } of API_FIELDS) {
      assert.equal(properties[field].type, "string", field);
      assert.equal(configStatus[key].source, "panel", field);
      assert.equal(configStatus[key].portalUrl, url, key);
      assert.equal(settings.apiPortalUrls[key], url, key);
    }
    assert.equal(properties.mineruApiKey.type, "string", "server-only legacy alias");
    for (const [field, key] of Object.entries(channels)) {
      assert.equal(configStatus[key].masked, "FAK••••••" + patch[field].slice(-2));
      assert.ok(configStatus[key].portalUrl.startsWith("https://"));
      assert.equal(JSON.stringify(saved).includes(patch[field]), false, field);
    }
    const expected = resolveConfigEnvironment({ dataDir: data, env: {} });
    assert.equal(expected.SEMANTIC_SCHOLAR_API_KEY, patch.s2ApiKey);
    assert.equal(expected.SCIVERSE_API_TOKEN, patch.sciverseApiKey);
    assert.equal(expected.MINERU_API_TOKEN, patch.mineruApiToken);
    const client = startMcpServer(serverPath, {
      env: { ...env, SANMU_DATA_DIR: data, SANMU_DISABLE_SCIVERSE_CRED_FILE: "1",
        USER_CONFIG_S2_API_KEY: "", S2_API_KEY: "", SEMANTIC_SCHOLAR_API_KEY: "",
        USER_CONFIG_MINERU_API_TOKEN: "", MINERU_API_TOKEN: "",
        SANMU_TEST_EXPECTED_CHANNELS: JSON.stringify(expected) },
      cwd: workspace
    });
    try {
      const result = await client.call("doctor_status");
      assert.deepEqual(result.structuredContent.doctorReport.doctor.mismatches, []);
      const proxy = await client.call("save_config", { clearKeys: ["s2ApiKey"] });
      assert.equal(proxy.structuredContent.configStatus.semantic_scholar_api_key.source, "ai4scholar (panel)");
      assert.equal(resolveConfigEnvironment({ dataDir: data, env: {} }).AI4SCHOLAR_S2_PROXY, "1");
      const clear = await client.call("save_config", { clearKeys: ["mineruApiKey", "ai4scholarApiKey"] });
      assert.equal(clear.structuredContent.configStatus.mineru_api_token.configured, false);
      const legacy = await client.call("save_config", { mineruApiKey: "MINERU_LEGACY_EXAMPLE" });
      assert.equal(legacy.structuredContent.configStatus.mineru_api_token.source, "panel");
      assert.equal(resolveConfigEnvironment({ dataDir: data, env: {} }).MINERU_API_TOKEN, "MINERU_LEGACY_EXAMPLE");
      await client.call("save_config", { clearKeys: [...Object.keys(channels), "politeEmail"] });
      assert.deepEqual(resolveConfigEnvironment({ dataDir: data, env: {} }), {});
    } finally { await client.close(); }
  });

  await t.test("argument validation rejects destructive defaults and malformed values", async () => {
    reset();
    for (const [name, args] of [
      ["search_papers", { query: " " }], ["search_papers", { query: "x", limit: -1 }],
      ["search_papers", { query: "x", sources: ["bad"] }], ["search_papers", { query: "x", yearFrom: 2026, yearTo: 2020 }],
      ["manage_basket", { action: "remove" }], ["manage_basket", { action: "add", paper: { title: "x", identifiers: { doi: "oops" } } }],
      ["save_config", { zoteroUrl: "https://remote.example.test" }], ["save_config", { clearKeys: ["exportSubdir"] }],
      ["open_panel", []], ["search_author", { provider: "openalex" }], ["search_epmc", {}]
    ]) expectError(await call(name, args));
    assert.equal(existsSync(join(data, "state.json")), false);
  });

  await t.test("run IDs cannot delete root or escape; invalid batch deletes are all-or-nothing", async () => {
    reset(); makeRun();
    for (const runId of [".", "..", "../fixture-run", "folder/fixture-run", "C:\\outside"]) expectError(await call("manage_runs", { operation: "delete", runId }));
    expectError(await call("manage_runs", { operation: "delete", runIds: ["fixture-run", "."] }));
    assert.equal(existsSync(join(data, "runs/fixture-run/run.json")), true);
    expectError(await call("manage_runs", { operation: "merge", runIds: ["missing"] }));
    expectError(await call("manage_runs", { operation: "load", runId: "missing" }));
    const deleted = await call("manage_runs", { operation: "delete", runIds: ["fixture-run", "fixture-run"] });
    assert.equal(deleted.structuredContent.deletedCount, 1);
  });

  await t.test("batch basket additions validate every paper before changing stored state", async () => {
    for (const invalid of [
      { title: 'Bad identifiers', identifiers: { doi: '10.1234/not-an-array' } },
      { title: 'Bad authors', authors: 'Alice' },
      { title: ' ' },
      { title: 'Invalid key', paper_key: '__proto__', user_note: 'lost note' }
    ]) {
      reset();
      expectError(await call('manage_basket', { action: 'add', papers: [paper(), invalid] }));
      assert.equal(existsSync(join(data, 'state.json')), false);
      const panel = await call('open_panel');
      assert.equal(panel.isError, undefined);
      assert.deepEqual(panel.structuredContent.basket, []);
    }
  });

  await t.test('legacy note RPC applies the same key and type checks as the public basket tool', async () => {
    for (const params of [
      { paperKey: '__proto__', userNote: 'lost note' },
      { paperKey: 'doi:10.1234/one', userTags: [42] },
      { paperKey: 'doi:10.1234/one', userNote: { unexpected: true } }
    ]) {
      reset();
      const reply = await handleRequest({ jsonrpc: '2.0', id: id++, method: '_set_paper_note_tags', params });
      expectError(reply.result);
      assert.equal(existsSync(join(data, 'state.json')), false);
    }
  });

  await t.test("run files stay inside their run and private state/config/keys never return plaintext", async () => {
    reset(); const dir = makeRun();
    json(join(data, "config.json"), { exaApiKey: "FAKE_UNIT_PANEL_KEY" });
    writeFileSync(join(workspace, "note.txt"), "readable external note FAKE_UNIT_PANEL_KEY");
    expectError(await call("read_run_file", { runId: "fixture-run", relativePath: "../../config.json" }));
    expectError(await call("read_run_file", { relativePath: join(data, "config.json") }));
    const credentialFile = join(workspace, "local-api-keys.json");
    json(credentialFile, { server: "FAKE_PRIVATE_KEY" });
    expectError(await call("read_run_file", { relativePath: credentialFile }), /密钥/);
    const normal = await call("read_run_file", { relativePath: join(workspace, "note.txt") });
    assert.equal(normal.structuredContent.content, "readable external note [REDACTED]");
    const report = await call("read_run_file", { runId: "fixture-run", relativePath: "papers.json" });
    assert.equal(report.structuredContent.fullPath, join(dir, "papers.json"));
  });

  await t.test("long run files are paged without gaps and expose continuation in model text", async () => {
    reset();
    const dir = makeRun();
    const source = '研究数据 abc\n'.repeat(2700);
    writeFileSync(join(dir, 'long.md'), source);
    const first = await call('read_run_file', { runId: 'fixture-run', relativePath: 'long.md' });
    assert.equal(first.structuredContent.content.length, 12000);
    assert.equal(first.structuredContent.nextOffset, 12000);
    assert.equal(first.structuredContent.totalChars, source.length);
    assert.match(first.content[0].text, /offset=12000/);
    const second = await call('read_run_file', { runId: 'fixture-run', relativePath: 'long.md', offset: 12000, maxChars: 120000 });
    assert.equal(first.structuredContent.content + second.structuredContent.content, source);
    assert.equal(second.structuredContent.nextOffset, null);
    assert.equal(second.structuredContent.truncated, false);
    const eof = await call('read_run_file', { runId: 'fixture-run', relativePath: 'long.md', offset: source.length + 10 });
    assert.equal(eof.structuredContent.content, '');
    expectError(await call('read_run_file', { runId: 'fixture-run', relativePath: 'long.md', offset: -1 }));
    expectError(await call('read_run_file', { runId: 'fixture-run', relativePath: 'long.md', maxChars: 120001 }));
  });

  await t.test("damaged state cannot be silently replaced by an empty basket", async () => {
    reset(); const corrupt = '{"basket": [';
    writeFileSync(join(data, "state.json"), corrupt);
    expectError(await call("manage_basket", { action: "clear" }), /保留原文件/);
    assert.equal(readFileSync(join(data, "state.json"), "utf8"), corrupt);
  });

  await t.test("only a main run can populate empty navigation, including after reopening and deleting", async () => {
    reset();
    const credits = (await call("search_ai4scholar", { mode: "credits" })).structuredContent;
    assert.ok(credits.subRun?.runId);
    assert.equal(credits.activeRun, null);
    assert.deepEqual(credits.runNavHistory, []);
    const reopened = (await call("open_panel")).structuredContent;
    assert.equal(reopened.activeRun, null);
    assert.equal(reopened.recentRuns[0].runId, credits.subRun.runId);
    const main = (await call("search_papers", { query: "main" })).structuredContent.activeRun;
    const removed = await call("manage_runs", { operation: "delete", runId: main.runId });
    assert.equal(removed.structuredContent.activeRun, null);
    assert.equal((await call("open_panel")).structuredContent.activeRun, null);
    const loaded = await call("manage_runs", { operation: "load", runId: credits.subRun.runId });
    assert.equal(loaded.structuredContent.activeRun.runId, credits.subRun.runId);
    reset();
    makeRun("legacy");
    const first = await call("search_ai4scholar", { mode: "credits" });
    assert.equal(first.structuredContent.activeRun.runId, "legacy");
    assert.equal((await call("open_panel")).structuredContent.activeRun.runId, "legacy");
  });

  await t.test("failed Python bundles return MCP errors; partial results remain usable and secrets redacted", async () => {
    reset();
    const failed = await call("search_papers", { query: "fail" });
    expectError(failed, /fixture source failed/);
    assert.ok(failed.structuredContent.error.runId);
    const panel = (await call("open_panel")).structuredContent;
    assert.equal(panel.activeRun, null);
    assert.deepEqual(panel.runNavHistory, []);
    assert.equal(JSON.stringify(failed).includes(env.USER_CONFIG_EXA_API_KEY), false);
    const partial = await call("search_papers", { query: "partial" });
    assert.equal(partial.isError, undefined);
    assert.equal(partial.structuredContent.activeRun.run.status, "partial");
    const author = await call("search_author", { provider: "semantic-scholar", authorId: "42", query: "Alice Lee", fromPaper: "10.1234/fixture" });
    expectError(author);
    assert.equal(readdirSync(join(data, "runs")).some((name) => name.startsWith("author-oa")), false);
  });

  await t.test("search providers keep sub-runs out of navigation and apply only supported rank flags", async () => {
    reset();
    json(join(data, "config.json"), { easyscholarSecretKey: "FAKE_RANK_KEY" });
    const main = await call("search_papers", { query: "first" });
    const firstId = main.structuredContent.activeRun.runId;
    const state = () => JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
    for (const [name, args, command, ranks] of [
      ["lookup_paper", { id: "10.1234/fixture" }, "lookup", true],
      ["explore_related", { id: "10.1234/fixture" }, "related", true],
      ["search_author", { provider: "openalex", query: "Alice" }, "author", true],
      ["search_epmc", { query: "partial" }, "epmc", true],
      ["resolve_oa_and_pdf", { inputIdOrRun: firstId }, "oa", false],
      ["search_ai4scholar", { query: "first" }, "ai4scholar", true],
      ["search_sciverse", { query: "first" }, "sciverse", true],
    ]) {
      const result = await call(name, { ...args, preserveActiveRun: true });
      assert.equal(result.isError, undefined, name);
      const { activeRun, subRun } = result.structuredContent;
      assert.equal(activeRun.runId, firstId, name);
      assert.notEqual(subRun.runId, firstId, name);
      assert.equal(subRun.run.command, command, name);
      assert.equal(subRun.run.query.args.includes("--with-ranks"), ranks, name);
      assert.equal(state().lastRunId, firstId, name);
      assert.deepEqual(state().runNavHistory, [firstId], name);
    }
    const credits = await call("search_ai4scholar", { mode: "credits" });
    assert.equal(credits.structuredContent.activeRun.runId, firstId);
    assert.equal(credits.structuredContent.subRun.run.command, "ai4scholar");
    assert.equal(credits.structuredContent.creditsBalance, null);
    const failed = await call("lookup_paper", { id: "fail" });
    expectError(failed);
    assert.equal(failed.structuredContent.error.exitCode, 3);
    assert.deepEqual(state().runNavHistory, [firstId]);
    const next = await call("search_exa", { query: "next" });
    const secondId = next.structuredContent.activeRun.runId;
    assert.equal(next.structuredContent.subRun, undefined);
    const merged = await call("manage_runs", { operation: "merge", runIds: [firstId, secondId] });
    const diff = await call("manage_runs", { operation: "diff", beforeRunId: firstId, afterRunId: secondId });
    assert.deepEqual(state().runNavHistory, [firstId, secondId,
      merged.structuredContent.activeRun.runId, diff.structuredContent.activeRun.runId]);
    for (const mode of ["draw", "auto-cite"]) {
      const result = await call("ai4scholar_draw_and_cite", { mode, prompt: "sample text ".repeat(10) });
      assert.equal(result.isError, undefined, mode);
      assert.equal(result.structuredContent.activeRun.run.query.args.includes("--with-ranks"), mode === "auto-cite");
      assert.equal(result.structuredContent.drawResult, null);
      assert.equal(result.structuredContent.autoCiteResult, null);
    }
  });

  await t.test("rank enrichment updates papers without invalidating original manifest or navigation", async () => {
    reset();
    const dir = makeRun();
    const entries = ["run.json", "papers.json"].map((path) => {
      const bytes = readFileSync(join(dir, path));
      return { path, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
    });
    json(join(dir, "manifest.json"), { algorithm: "sha256", files: entries });
    await call("open_panel", { runId: "fixture-run" });
    const result = await call("lookup_venue_rank", { runId: "fixture-run", preserveActiveRun: true });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.activeRun.runId, "fixture-run");
    assert.equal(JSON.parse(readFileSync(join(dir, "papers.json"), "utf8"))[0].venue_rank.if, 20);
    const updated = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    for (const entry of updated.files) {
      const bytes = readFileSync(join(dir, entry.path));
      assert.equal(entry.sha256, createHash("sha256").update(bytes).digest("hex"));
      assert.equal(entry.size, bytes.length);
    }
    assert.deepEqual(updated.files.find((entry) => entry.path === "run.json"), entries[0]);
    // A damaged manifest must be rejected before touching original papers.
    json(join(dir, "manifest.json"), { algorithm: "sha256", files: [] });
    const original = readFileSync(join(dir, "papers.json"), "utf8");
    expectError(await call("lookup_venue_rank", { runId: "fixture-run" }), /哈希清单/);
    assert.equal(readFileSync(join(dir, "papers.json"), "utf8"), original);
  });

  await t.test("rank writeback rejects stale hashes, sizes, duplicates and valid concurrent edits", async () => {
    reset();
    const dir = makeRun();
    const target = join(dir, "papers.json");
    const manifest = join(dir, "manifest.json");
    const entry = () => {
      const bytes = readFileSync(target);
      return { path: "papers.json", sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
    };
    for (const entries of [[{ ...entry(), sha256: "0".repeat(64) }], [{ ...entry(), size: 1 }], [entry(), entry()]]) {
      json(manifest, { algorithm: "sha256", files: entries });
      const before = [target, manifest].map(file => readFileSync(file));
      expectError(await call("lookup_venue_rank", { runId: "fixture-run" }), /哈希清单/);
      assert.deepEqual([target, manifest].map(file => readFileSync(file)), before);
    }

    json(manifest, { algorithm: "sha256", files: [entry()] });
    const pending = call("lookup_venue_rank", { runId: "fixture-run", venues: ["wait-after-read"] });
    const ready = join(dir, "rank-read");
    for (let n = 0; n < 250 && !existsSync(ready); n++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(existsSync(ready), "rank fixture did not observe the original input");
    json(target, [paper("newer")]);
    json(manifest, { algorithm: "sha256", files: [entry()] });
    const newer = [target, manifest].map(file => readFileSync(file));
    writeFileSync(join(dir, "rank-release"), "");
    expectError(await pending, /原批次/);
    assert.deepEqual([target, manifest].map(file => readFileSync(file)), newer);
  });

  await t.test("concurrent operations preserve baskets and evidence across awaited Python/network work", async () => {
    reset();
    const results = await Promise.all([
      call("manage_basket", { action: "add", paper: paper("one") }),
      call("explore_related", { id: "slow" }),
      call("manage_basket", { action: "add", paper: paper("two") }),
      call("manage_basket", { action: "update_evidence", paperKey: "doi:10.1234/one", stage: "read" })
    ]);
    for (const result of results) assert.equal(result.isError, undefined);
    const state = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
    assert.equal(state.basket.length, 2);
    assert.equal(state.evidenceMap["doi:10.1234/one"].stage, "read");
  });

  await t.test("metadata and snippets never auto-claim reading or attach EPMC files to every hit", async () => {
    reset(); const dir = makeRun("fixture-run", [paper("one"), paper("two")], { command: "epmc" });
    writeFileSync(join(dir, "fulltext.xml"), "<article/>");
    json(join(dir, "results.json"), { type: "maps", results: [{ data: { title: "Map result", snippet: "DOI 10.1234/mention" }, type: "maps" }] });
    const state = (await call("open_panel", { runId: "fixture-run" })).structuredContent;
    assert.equal(state.activeRun.papers[0].handoff_stage, "file_obtained");
    assert.equal(state.activeRun.papers[1].handoff_stage, "discovered");
    assert.equal(state.activeRun.results[0].candidate_paper, null);
    json(join(dir, "results.json"), { type: "scholar", results: [{ data: { title: "Scholar result", snippet: "brief excerpt" }, type: "scholar" }] });
    const candidate = (await call("open_panel", { runId: "fixture-run" })).structuredContent.activeRun.results[0].candidate_paper;
    assert.equal(candidate.evidence_level, "metadata_only");
    assert.equal(candidate.abstract, "");
    assert.equal(candidate.search_snippet, "brief excerpt");
    assert.equal(candidate.handoff_stage, "discovered");
  });

  await t.test("abstract enrichment refuses the first unrelated hit and leaves identity unchanged", async () => {
    reset();
    const result = await call("manage_basket", { action: "enrich_abstract", paper: { title: "Wrong target", identifiers: {}, authors: [] } });
    expectError(result, /未找到/);
    assert.equal(existsSync(join(data, "state.json")), false);
    assert.equal(readdirSync(join(data, "runs")).some((name) => name.startsWith(".enrich")), false);
  });

  await t.test("export_to_workspace is removed and citations preview provides four formats (incl. RIS & BibTeX vol/pages) with unique keys", async () => {
    reset();
    const notFound = await handleRequest({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name: "export_to_workspace", arguments: { exportType: "markdown_cards" } } });
    assert.equal(notFound.error.code, -32601);
    const p1 = { ...paper("one"), journal_info: { name: "Nature", volume: "612", issue: "7938", pages: "10-18" } };
    const p2 = paper("two");
    await call("manage_basket", { action: "add", papers: [p1, p2] });
    const state = (await call("open_panel")).structuredContent;
    const cites = state.citationsPreview;
    assert.ok(cites.gbt7714);
    assert.ok(cites.bibtex);
    assert.ok(cites.apa);
    assert.ok(cites.ris);
    assert.match(cites.bibtex, /volume = \{612\}/);
    assert.match(cites.bibtex, /number = \{7938\}/);
    assert.match(cites.bibtex, /pages = \{10-18\}/);
    assert.match(cites.ris, /TY  - JOUR[\s\S]+VL  - 612[\s\S]+IS  - 7938[\s\S]+SP  - 10[\s\S]+EP  - 18[\s\S]+ER  -/);
    const keys = [...cites.bibtex.matchAll(/@article\{([^,]+)/g)].map((m) => m[1]);
    assert.equal(new Set(keys).size, 2);
  });

  await t.test("EPMC suppl copying preserves SI bytes and does not copy fulltext.xml into user saveDir", async () => {
    reset();
    const result = await call("search_epmc", { query: "fixture", fetchMode: "suppl", saveDir: join(workspace, "epmc-export") });
    assert.equal(result.isError, undefined);
    const active = result.structuredContent.activeRun;
    assert.ok(active.run.exported_save_dir);
    assert.deepEqual(readFileSync(join(active.run.exported_save_dir, "supplementary", "figure.webp")), Buffer.from("RIFF-fixture"));
    assert.equal(existsSync(join(active.run.exported_save_dir, "fulltext.xml")), false);
    assert.equal(JSON.parse(readFileSync(join(active.runDir, "run.json"), "utf8")).exported_save_dir, undefined);
  });

  await t.test("PDF saves avoid existing files and do not downgrade completed reading", async () => {
    reset(); const dest = join(workspace, "pdf-export"); mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, "2025-Same title.pdf"), "existing PDF");
    json(join(data, "state.json"), { evidenceMap: { "doi:10.1234/one": { stage: "read" } }, basket: [paper()] });
    const result = await call("resolve_oa_and_pdf", { action: "download_pdf", pdfUrl: "https://example.test/paper.pdf", title: "Same title", year: 2025, doi: "10.1234/one", saveDir: dest });
    assert.equal(result.isError, undefined);
    assert.equal(readFileSync(join(dest, "2025-Same title.pdf"), "utf8"), "existing PDF");
    assert.notEqual(result.structuredContent.lastDownload.pdfPath, join(dest, "2025-Same title.pdf"));
    assert.equal(result.structuredContent.recentRuns[0].savedPath, result.structuredContent.lastDownload.pdfPath);
    assert.equal(JSON.parse(readFileSync(join(result.structuredContent.lastDownload.outDir, "acquisition.json"), "utf8")).saved_pdf_path, result.structuredContent.lastDownload.pdfPath);
    const linked = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
    assert.equal(linked.evidenceMap["doi:10.1234/one"].stage, "read");
    assert.equal(linked.basket[0].local_pdf_path, result.structuredContent.lastDownload.pdfPath);
    assert.equal(linked.evidenceMap["doi:10.1234/one"].pdfPath, linked.basket[0].local_pdf_path);
    assert.doesNotMatch(result.content[0].text, /核验成功/);
  });

  await t.test("direct PDF URL detection, machine TDM filtering, DOI suffix stripping and payload compaction", async () => {
    reset();
    const richPaper = {
      ...paper("frontiers", "Frontiers OA Paper"),
      versions: [{ title: "Duplicate version" }],
      conflicts: [{ field: "year", values: [2024, 2025] }],
      authors: [{
        name: "Alice Lee",
        affiliations: ["South China Agricultural University (CN)", "College of Materials and Energy South China Agricultural University Guangzhou Guangdong 510643 P. R. China"],
        raw_affiliation_strings: ["Raw long affiliation string"]
      }],
      venue_rank: { if: 15.2, badges: ["IF 15.2"], official_all: { huge: "payload" }, official_select: { huge: "payload" } },
      oa_locations: [
        { url: "https://www.frontiersin.org/articles/10.3389/fchem.2022.1048504/pdf", provider: "openalex", is_oa: true, license_status: "open" },
        { url: "https://www.mdpi.com/1422-0067/25/16/8842/pdf?version=1", provider: "openalex", is_oa: true, license_status: "open" },
        { url: "https://api.elsevier.com/content/article/PII:S1005030223007259?httpAccept=text/xml", provider: "crossref" }
      ]
    };
    const dir = makeRun("compact-run", [richPaper]);
    json(join(dir, "results.json"), {
      type: "scholar",
      results: [{
        type: "scholar",
        data: {
          title: "ACS Paper",
          link: "https://pubs.acs.org/aaemcq/article-abstract/doi/10.1021/acsaem.6c02744/5450803",
          snippet: "Body text\n## References\nRef 1 doi:10.1038/ncomms8938"
        }
      }]
    });
    const sc = (await call("open_panel", { runId: "compact-run" })).structuredContent;
    const enriched = sc.activeRun.papers[0];
    assert.equal(enriched.versions, undefined);
    assert.equal(enriched.conflicts, undefined);
    assert.equal(enriched.authors[0].raw_affiliation_strings, undefined);
    assert.deepEqual(enriched.authors[0].affiliations, ["South China Agricultural University (CN)"]);
    assert.equal(enriched.venue_rank.official_all, undefined);
    assert.equal(enriched.candidate_pdf_urls.length, 2);
    assert.equal(enriched.clickable_links.some((l) => l.url.includes("api.elsevier.com")), false);
    assert.deepEqual(sc.activeRun.results[0].extracted_dois, ["10.1021/acsaem.6c02744"]);
  });

  await t.test("Serper webpage and scholar params reach the Python route and unsupported types are rejected", async () => {
    reset();
    expectError(await call("search_serper", { type: "reviews", query: "place" }));
    const result = await call("search_serper", { type: "scholar", query: "photocatalysis", params: { hl: "en", sortBy: "newest" } });
    assert.equal(result.isError, undefined);
    const args = result.structuredContent.activeRun.run.query.args;
    assert.deepEqual(JSON.parse(args[args.indexOf("--params") + 1]), { hl: "en", sortBy: "newest" });
  });

  await t.test("ordinary HTTP services cannot masquerade as Zotero", async () => {
    reset(); fetchImpl = async () => new Response("{}", { status: 200 });
    assert.equal((await call("open_panel")).structuredContent.configStatus.zotero_local.online, false);
    fetchImpl = async () => new Response("{}", { status: 404, headers: { "Zotero-Server-ID": "fixture-server" } });
    assert.equal((await call("open_panel")).structuredContent.configStatus.zotero_local.online, false);
  });

  await t.test("undo refuses arbitrary keys and legacy evidence matches before touching Zotero", async () => {
    reset(); let touched = 0;
    fetchImpl = async () => { touched++; throw new Error("should not fetch"); };
    json(join(data, "state.json"), { basket: [], evidenceMap: { x: { zoteroMatch: { matched: true, createdByPlugin: true, itemKey: "ABCD2345" } } } });
    expectError(await call("manage_basket", { action: "undo_zotero_save", zoteroItemKey: "ABCD2345" }), /拒绝删除/);
    assert.equal(touched, 0);
  });

  await t.test("Zotero exact DOI matching, trusted create/readback and undo version protection", async () => {
    reset();
    let version = 7;
    let created = false;
    let deleted = 0;
    let postCount = 0;
    const record = () => ({ key: "ABCD2345", version, data: { itemType: "journalArticle", title: "Same title", DOI: "10.1234/one", creators: [{ name: "Alice Lee" }], tags: [{ tag: "sanmu-paper-search" }] } });
    fetchImpl = async (raw, options = {}) => {
      const url = new URL(raw);
      const response = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Zotero-Server-ID": "fixture-server", "Zotero-API-Version": "3" } });
      if (url.pathname === "/api/") return response({});
      if (url.pathname.endsWith("/collections")) return response([]);
      if (url.pathname === "/api/local/authorize") return response({ key: "FAKE_ZOTERO_WRITE_KEY", remember: true });
      if (url.pathname.endsWith("/children")) return response([]);
      if (url.pathname.endsWith("/ABCD2345") && options.method === "DELETE") { deleted++; return new Response(null, { status: 204 }); }
      if (url.pathname.endsWith("/ABCD2345")) return response(record());
      if (options.method === "POST") { postCount++; created = true; return response({ successful: { "0": record() } }); }
      // A prefix DOI with the same title must not suppress a distinct creation.
      return response(created ? [record()] : [{ key: "ZZZZ2345", data: { title: "Same title", DOI: "10.1234/one-extra", collections: [] } }]);
    };
    const saved = await call("manage_basket", { action: "save_to_zotero", paper: paper("one") });
    assert.equal(saved.isError, undefined);
    assert.equal(postCount, 1);
    assert.equal(saved.structuredContent.zoteroSaveResult.undoAvailable, true);
    assert.equal(JSON.stringify(saved).includes("FAKE_ZOTERO_WRITE_KEY"), false);
    version = 8;
    expectError(await call("manage_basket", { action: "undo_zotero_save", zoteroItemKey: "ABCD2345" }), /版本已改变/);
    assert.equal(deleted, 0);
    version = 7;
    const undone = await call("manage_basket", { action: "undo_zotero_save", zoteroItemKey: "ABCD2345" });
    assert.equal(undone.isError, undefined);
    assert.equal(deleted, 1);
    assert.equal(JSON.parse(readFileSync(join(data, "state.json"), "utf8")).zoteroImports.ABCD2345, undefined);
  });

  await t.test("v1.7.0 Req 0: cross-harness env resolution ignores unexpanded ${...} templates and falls back across DSH/Claude", async () => {
    assert.equal(resolveEnvPath(""), "");
    assert.equal(resolveEnvPath("  "), "");
    assert.equal(resolveEnvPath("${SANMU_WORKSPACE_ROOT}"), "");
    assert.equal(resolveEnvPath("prefix/${user_config.politeEmail}"), "");
    assert.equal(resolveEnvPath("F:\\knowledge-base"), "F:\\knowledge-base");
    assert.equal(readUserConfigFromEnv("USER_CONFIG_POLITE_EMAIL", { USER_CONFIG_POLITE_EMAIL: "${user_config.politeEmail}" }), "");
    assert.equal(readUserConfigFromEnv("USER_CONFIG_POLITE_EMAIL", { USER_CONFIG_POLITE_EMAIL: "real@scau.edu.cn" }), "real@scau.edu.cn");

    const dshPaths = resolveHostPaths({
      SANMU_WORKSPACE_ROOT: "${SANMU_WORKSPACE_ROOT}",
      DSH_WORKSPACE_ROOT: "/tmp/dsh-workspace",
      SANMU_DATA_DIR: "${SANMU_DATA_DIR}",
      DSH_HOME: "/tmp/dsh-home"
    });
    assert.equal(dshPaths.workspaceRoot, "/tmp/dsh-workspace");
    assert.equal(dshPaths.pluginData, join("/tmp/dsh-home", "plugin-data", "sanmu-paper-search"));

    const claudePaths = resolveHostPaths({
      SANMU_WORKSPACE_ROOT: "${SANMU_WORKSPACE_ROOT}",
      CLAUDE_PROJECT_DIR: "/tmp/claude-proj",
      CLAUDE_PLUGIN_DATA: "/tmp/claude-data"
    });
    assert.equal(claudePaths.workspaceRoot, "/tmp/claude-proj");
    assert.equal(claudePaths.pluginData, "/tmp/claude-data");
  });

  await t.test('DSH bundle starts outside its package and explicitly passes credentials through the host environment scrub', async () => {
    const patch = resolve(here, '../../cordis.patch.yml');
    const patchText = readFileSync(patch, 'utf8');
    const idMatch = patchText.match(/-\s*id:\s*([^\r\n#]+)/);
    const nameMatch = patchText.match(/name:\s*["']?([^"'\r\n#]+)["']?/);
    const row = { id: idMatch?.[1]?.trim(), name: nameMatch?.[1]?.trim() };
    const hostEnv = { DSH_HOME: join(root, 'dsh-home'), DSH_WORKSPACE_ROOT: workspace,
      USER_CONFIG_EXA_API_KEY: 'FAKE_DSH_EXA_KEY', USER_CONFIG_SCIVERSE_API_KEY: 'FAKE_DSH_SCIVERSE_KEY', USER_CONFIG_POLITE_EMAIL: 'dsh@example.test' };
    assert.equal(row.name, 'sanmu-skills');
    const shell = resolve(here, '../..');
    const adapter = resolve(shell, JSON.parse(readFileSync(join(shell, 'package.json'), 'utf8')).main);
    const localAdapter = join(plugin, 'scripts/dsh-plugin.mjs');
    copyFileSync(adapter, localAdapter);
    copyFileSync(serverPath, join(plugin, 'scripts/mcp-server.mjs'));
    const module = await import(pathToFileURL(localAdapter).href);
    const config = module.createMcpConfig(hostEnv);
    const childEnv = Object.fromEntries(Object.keys(process.env).filter(k => /API_KEY|USER_CONFIG|SANMU_|CLAUDE_|DSH_/.test(k)).map(k => [k, '']));
    const client = startMcpServer(config.args[0], { env: { ...childEnv, ...config.env }, cwd: config.cwd || workspace });
    try {
      await client.request('initialize');
      const panel = await client.call('open_panel');
      assert.equal(panel.isError, undefined);
      assert.equal(panel.structuredContent.settings.workspaceRoot, workspace);
      assert.equal(panel.structuredContent.settings.runsDir, join(hostEnv.DSH_HOME, 'plugin-data/sanmu-paper-search/runs'));
      assert.equal(panel.structuredContent.nativePanel.kind, 'sanmu-paper-search');
      assert.equal(panel.structuredContent.panelUrl, undefined);
      assert.equal(panel.structuredContent.configStatus.exa_api_key.configured, true);
      assert.equal(JSON.stringify(panel).includes('FAKE_DSH_EXA_KEY'), false);
      const doctor = await client.call('doctor_status');
      assert.equal(doctor.structuredContent.doctorReport.doctor.emails.POLITE_EMAIL, 'dsh@example.test');
    } finally { await client.close(); }
  });

  await t.test("v1.7.0 Req 1 & 2: search_papers --sort and search_author --topic/--sort reach Python CLI", async () => {
    reset();
    const sRes = await call("search_papers", { query: "single atom Ni", sort: "cited", limit: 8 });
    assert.equal(sRes.isError, undefined);
    const sArgs = sRes.structuredContent.activeRun.run.query.args;
    assert.equal(sArgs[sArgs.indexOf("--sort") + 1], "cited");

    const aRes = await call("search_author", {
      provider: "openalex",
      authorId: "A5047449616",
      topic: "photocatalytic",
      sort: "cited",
      limit: 6
    });
    assert.equal(aRes.isError, undefined);
    const aArgs = aRes.structuredContent.activeRun.run.query.args;
    assert.equal(aArgs[aArgs.indexOf("--topic") + 1], "photocatalytic");
    assert.equal(aArgs[aArgs.indexOf("--sort") + 1], "cited");
  });

  await t.test("v1.7.0 Req 3: claim_browser_pdf claims matched DOI/title PDF and unique recent fallback PDF", async () => {
    reset();
    const dlDir = join(root, "mock-downloads");
    const saveDir = join(workspace, "claimed-pdfs");
    mkdirSync(dlDir, { recursive: true });
    process.env.SANMU_BROWSER_DOWNLOAD_DIR = dlDir;
    copyFileSync(resolve(here, '../../skills/sanmu-paper-search/scripts/fetch_pdf.py'), join(plugin, 'scripts/fetch_pdf.py'));
    try {
      // 1. Exact DOI/title match in first-page text
      const matchedFile = join(dlDir, "browser-download-1.pdf");
      writePdf(
        matchedFile,
        "Single Atom Ni Photocatalytic Hydrogen Evolution DOI: 10.1002/adma.202313513"
      );
      await call("manage_basket", { action: "add", paper: {
        ...paper(), identifiers: { doi: ["10.1002/adma.202313513"] }, paper_key: "doi:10.1002/adma.202313513"
      } });
      const claimRes = await call("resolve_oa_and_pdf", {
        action: "claim_browser_pdf",
        doi: "10.1002/adma.202313513",
        title: "Single Atom Ni Photocatalytic Hydrogen Evolution",
        year: 2024,
        paperKey: "doi:10.1002/adma.202313513",
        saveDir
      });
      assert.equal(claimRes.isError, undefined);
      assert.equal(claimRes.structuredContent.lastDownload.identity_status, "matched");
      assert.ok(existsSync(claimRes.structuredContent.lastDownload.pdfPath));
      assert.match(claimRes.structuredContent.lastDownload.pdfPath, /2024-Single Atom Ni Photocatalytic Hydrogen Evolution-02313513\.pdf$/);
      const savedState = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
      assert.equal(savedState.evidenceMap["doi:10.1002/adma.202313513"].stage, "identity_checked");
      assert.equal(savedState.basket[0].local_pdf_path, claimRes.structuredContent.lastDownload.pdfPath);

      // 2. Unique recent (<3 min) scanned/unreadable PDF fallback -> needs_review & file_obtained
      rmSync(dlDir, { recursive: true, force: true });
      mkdirSync(dlDir, { recursive: true });
      const fallbackSaveDir = join(workspace, "claimed-fallback");
      writeFileSync(join(dlDir, "scanned-only.pdf"), "%PDF-1.7\n<binary-image-stream-only>\n%%EOF");
      const rpcFallback = await handleRequest({
        jsonrpc: "2.0",
        id: id++,
        method: "_claim_browser_pdf",
        params: {
          doi: "10.1021/acscatal.4c00001",
          title: "Scanned Paper Title",
          year: 2025,
          paperKey: "doi:10.1021/acscatal.4c00001",
          saveDir: fallbackSaveDir
        }
      });
      assert.equal(rpcFallback.result.isError, undefined);
      assert.equal(rpcFallback.result.structuredContent.lastDownload.identity_status, "needs_review");
      const savedState2 = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
      assert.equal(savedState2.evidenceMap["doi:10.1021/acscatal.4c00001"].stage, "file_obtained");
    } finally {
      delete process.env.SANMU_BROWSER_DOWNLOAD_DIR;
      copyFileSync(join(here, 'mcp-python-fixture.py'), join(plugin, 'scripts/fetch_pdf.py'));
    }
  });

  await t.test('browser PDF claim never verifies raw metadata and refuses a conflicting first-page DOI', async () => {
    reset();
    const dlDir = join(root, 'identity-downloads');
    mkdirSync(dlDir, { recursive: true });
    process.env.SANMU_BROWSER_DOWNLOAD_DIR = dlDir;
    copyFileSync(resolve(here, '../../skills/sanmu-paper-search/scripts/fetch_pdf.py'), join(plugin, 'scripts/fetch_pdf.py'));
    try {
      writePdf(join(dlDir, 'wrong-paper.pdf'), 'Unrelated study DOI: 10.1234/wrong', 'Expected Paper Title 10.1234/right');
      const result = await call('resolve_oa_and_pdf', { action: 'claim_browser_pdf', doi: '10.1234/right',
        title: 'Expected Paper Title', paperKey: 'doi:10.1234/right', saveDir: join(workspace, 'claim-identity') });
      expectError(result);
      assert.equal(existsSync(join(data, 'state.json')), false);
    } finally {
      delete process.env.SANMU_BROWSER_DOWNLOAD_DIR;
      copyFileSync(join(here, 'mcp-python-fixture.py'), join(plugin, 'scripts/fetch_pdf.py'));
    }
  });

  await t.test("v1.7.0 Req 5: user_tags and user_note persist, sync to Zotero parent tags + child note, and clean up on undo", async () => {
    reset();
    const targetPaper = paper("ni-sac", "Single Atom Ni/NiOx on g-C3N4");
    await call("manage_basket", { action: "add", paper: targetPaper });
    const noteRes = await handleRequest({
      jsonrpc: "2.0",
      id: id++,
      method: "_set_paper_note_tags",
      params: {
        paperKey: "doi:10.1234/ni-sac",
        user_tags: ["单原子Ni", "光催化析氢", "单原子Ni"],
        user_note: "含 XPS Ni 2p 分峰拟合参数与 AQY 波长依赖表"
      }
    });
    assert.equal(noteRes.result.isError, undefined);
    const basketItem = noteRes.result.structuredContent.basket[0];
    assert.deepEqual(basketItem.user_tags, ["单原子Ni", "光催化析氢"]);
    assert.equal(basketItem.user_note, "含 XPS Ni 2p 分峰拟合参数与 AQY 波长依赖表");
    const rawState = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
    assert.deepEqual(rawState.evidenceMap["doi:10.1234/ni-sac"].user_tags, ["单原子Ni", "光催化析氢"]);
    assert.equal(rawState.evidenceMap["doi:10.1234/ni-sac"].user_note, "含 XPS Ni 2p 分峰拟合参数与 AQY 波长依赖表");
    assert.equal(rawState.evidence, undefined);

    let parentPayload = null;
    let notePayload = null;
    const deletedKeys = [];
    const parentRec = () => ({
      key: "PRNT2345",
      version: 11,
      data: {
        itemType: "journalArticle",
        title: targetPaper.title,
        DOI: "10.1234/ni-sac",
        tags: parentPayload?.tags || [{ tag: "sanmu-paper-search" }, { tag: "单原子Ni" }, { tag: "光催化析氢" }]
      }
    });
    const childNoteRec = () => ({
      key: "NOTE5678",
      version: 12,
      data: {
        itemType: "note",
        parentItem: "PRNT2345",
        note: "<p>含 XPS Ni 2p 分峰拟合参数与 AQY 波长依赖表</p>",
        tags: [{ tag: "单原子Ni" }, { tag: "光催化析氢" }]
      }
    });
    fetchImpl = async (raw, options = {}) => {
      const url = new URL(raw);
      const response = (obj, status = 200) =>
        new Response(JSON.stringify(obj), {
          status,
          headers: { "Zotero-Server-ID": "fixture-server", "Zotero-API-Version": "3" }
        });
      if (url.pathname === "/api/") return response({});
      if (url.pathname.endsWith("/collections")) return response([]);
      if (url.pathname === "/api/local/authorize") return response({ key: "FAKE_ZOTERO_WRITE_KEY", remember: true });
      if (url.pathname.endsWith("/PRNT2345/children")) return response([childNoteRec()]);
      if (options.method === "DELETE") {
        deletedKeys.push(url.pathname.split("/").pop());
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith("/PRNT2345")) return response(parentRec());
      if (url.pathname.endsWith("/NOTE5678")) return response(childNoteRec());
      if (options.method === "POST" && url.pathname.endsWith("/items")) {
        const bodyArr = JSON.parse(options.body);
        if (bodyArr[0].itemType === "note") {
          notePayload = bodyArr[0];
          return response({ successful: { "0": childNoteRec() } });
        }
        parentPayload = bodyArr[0];
        return response({ successful: { "0": parentRec() } });
      }
      return response(parentPayload ? [parentRec()] : []);
    };

    const zSave = await call("manage_basket", { action: "save_to_zotero", paper: basketItem });
    assert.equal(zSave.isError, undefined);
    assert.ok(parentPayload.tags.some((t) => t.tag === "单原子Ni"));
    assert.ok(parentPayload.tags.some((t) => t.tag === "光催化析氢"));
    assert.ok(notePayload);
    assert.equal(notePayload.parentItem, "PRNT2345");
    assert.match(notePayload.note, /XPS Ni 2p/);
    assert.deepEqual(zSave.structuredContent.zoteroSaveResult.createdZoteroItems, ["PRNT2345", "NOTE5678"]);

    const zUndo = await call("manage_basket", { action: "undo_zotero_save", zoteroItemKey: "PRNT2345" });
    assert.equal(zUndo.isError, undefined);
    assert.deepEqual(deletedKeys, ["NOTE5678", "PRNT2345"]);
  });

  await t.test("v1.7.0 Req 6: buildRelationshipGraph identifies Co-cited Hubs and Bridge Papers", async () => {
    reset();
    const hubPaper = {
      paper_key: "doi:10.1000/hub",
      title: "Foundational Co-Cited Hub Paper",
      year: 2020,
      citation_count: 800,
      identifiers: { doi: ["10.1000/hub"] },
      authors: [{ name: "Hub Author" }],
      relations: [
        { type: "references", seed: "10.1000/seed1" },
        { type: "references", seed: "10.1000/seed2" }
      ]
    };
    const graph = buildRelationshipGraph(
      {
        runId: "rel-test",
        run: { command: "related", query: { id: "10.1000/seed1", relation: "references" } },
        papers: [hubPaper]
      },
      [],
      [],
      { evidenceMap: {} },
      {}
    );
    const hubNode = graph.nodes.find((n) => n.id === "doi:10.1000/hub");
    assert.ok(hubNode);
    assert.equal(hubNode.inDegree, 2);
    assert.equal(hubNode.connectedSourcesCount, 2);
    assert.equal(hubNode.isCoCitedHub, true);
    assert.equal(hubNode.isBridgeNode, true);
    assert.equal(graph.counts.coCitedHubs, 1);
    assert.equal(graph.counts.bridgeNodes, 1);
  });

  await t.test("v1.8.0 SciVerse MCP tool: search_sciverse content/figures & schema-materials export and config redaction", async () => {
    reset();
    await call("save_config", { sciverseApiKey: "sci_secret_unit_key_777" });
    const cfgRaw = readFileSync(join(data, "config.json"), "utf8");
    assert.match(cfgRaw, /sci_secret_unit_key_777/);

    const contentRes = await call("search_sciverse", {
      mode: "content",
      docId: "a".repeat(64),
      offset: 300,
      chars: 4000,
      downloadFigures: true,
      paperKey: "doi:10.1234/fixture",
      preserveActiveRun: true
    });
    assert.equal(contentRes.isError, undefined);
    assert.equal(contentRes.structuredContent.configStatus.sciverse_api_key.configured, true);
    const sc = contentRes.structuredContent.sciverseContent;
    assert.ok(sc);
    const runDir = contentRes.structuredContent.subRun.runDir;
    const entries = JSON.parse(readFileSync(join(runDir, "manifest.json"), "utf8")).files;
    const bytes = readFileSync(join(runDir, "run.json"));
    const entry = entries.find((item) => item.path === "run.json");
    assert.equal(entry.size, bytes.length);
    assert.equal(entry.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(sc.offset, 300);
    assert.ok(sc.exported_excerpt_path);
    assert.ok(existsSync(sc.exported_excerpt_path));
    assert.equal(sc.downloaded_figures.length, 1);
    assert.ok(existsSync(sc.downloaded_figures[0].saved_path));

    const matRes = await call("search_sciverse", {
      mode: "schema-materials",
      schemaId: "2008.12187v1-f78968c8e105",
      goal: "reproduction"
    });
    assert.equal(matRes.isError, undefined);
    const sm = matRes.structuredContent.sciverseMaterials;
    assert.ok(sm);
    assert.equal(sm.goal, "reproduction");
    assert.ok(sm.exported_materials_path);
    assert.ok(existsSync(sm.exported_materials_path));
    assert.ok(!JSON.stringify(matRes).includes("sci_secret_unit_key_777"));
  });

  await t.test("running document jobs survive clear and delete until their worker settles", async () => {
    reset();
    const scripts = join(plugin, "skills/sanmu-doc2md/scripts");
    const gate = join(scripts, "finish");
    const raw = join(workspace, "mock-raw");
    mkdirSync(scripts, { recursive: true });
    mkdirSync(raw, { recursive: true });
    writeFileSync(join(scripts, "build_markdown.py"), "# script discovery marker");
    writeFileSync(join(scripts, "build_research_document.py"), `
from pathlib import Path
import sys, time
gate = Path(__file__).with_name("finish")
for _ in range(600):
    if gate.exists():
        break
    time.sleep(0.025)
sys.exit("fixture assembly stopped")
`);
    const pdfPath = join(workspace, "pending.pdf");
    writePdf(pdfPath, "Document queue test");
    try {
      const started = await call("run_doc2md", { mode: "research", ocrEngine: "existing_raw", pdfPath,
        existingRawDir: "mock-raw", saveDir: "mock-output", async: true });
      const job = started.structuredContent.activeDoc2mdJob;
      assert.equal(job.status, "running");
      assert.equal(job.input.existingRawDir, raw);
      const manage = (action, background = true) => call("manage_doc2md", { action, jobId: job.jobId, async: background });
      const duplicate = await manage("resume");
      assert.match(duplicate.content[0].text, /正在后台运行/);
      assert.equal((await manage("clear_all")).structuredContent.clearedDoc2mdCount, 0);
      const deletion = await manage("delete");
      writeFileSync(gate, "");
      let current;
      for (let i = 0; i < 100; i++) {
        current = (await manage("status")).structuredContent.activeDoc2mdJob;
        if (current?.status === "failed") break;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      assert.equal(current?.status, "failed");
      assert.match(current.error, /fixture assembly stopped/);
      expectError(deletion, /运行/);
      expectError(await manage("rebuild", false), /fixture assembly stopped/);
      assert.equal((await manage("delete")).structuredContent.deletedDoc2mdJobId, job.jobId);
    } finally {
      rmSync(scripts, { recursive: true, force: true });
    }
  });

  await t.test("v1.9.0 doc2md: pick_system_path, list_zotero_pdf_items, run_doc2md research+SI & preview server", async () => {
    reset();
    process.env.SANMU_TEST_NO_BROWSER = "1";
    cpSync(resolve(here, "../../skills/sanmu-doc2md"), join(plugin, "skills/sanmu-doc2md"), {
      recursive: true, filter: name => !/(?:__pycache__|\.venv)$/.test(name)
    });
    await call("save_config", {
      mineruApiToken: "mineru_secret_token_999",
      doc2mdSubdir: "custom-kb-out"
    });

    const docsDir = join(workspace, "source-docs");
    mkdirSync(docsDir, { recursive: true });
    const mainPdfPath = join(docsDir, "Photocatalytic-Ni.pdf");
    const siPdfPath = join(docsDir, "Photocatalytic-Ni-SI.pdf");
    writePdf(mainPdfPath, "Single Atom Ni Photocatalyst. See Figure S1 and formula $E = h\\nu$.");
    writePdf(siPdfPath, "Supporting Information. Figure S1 TEM image of single atom Ni.");

    // 1. Test pick_system_path with automatic sibling SI detection
    process.env.SANMU_TEST_PICK_PATH = mainPdfPath;
    const picked = await call("pick_system_path", { mode: "file", filter: "pdf" });
    delete process.env.SANMU_TEST_PICK_PATH;
    assert.equal(picked.isError, undefined);
    assert.equal(picked.structuredContent.canceled, false);
    assert.equal(picked.structuredContent.path, mainPdfPath);
    assert.equal(picked.structuredContent.siblingSiPdfPath, siPdfPath);

    // 2. Test list_zotero_pdf_items with main + SI PDF redirect resolution
    fetchImpl = async (url) => {
      const u = String(url);
      if (u.endsWith("/api/")) {
        return new Response("", { status: 200, headers: { "zotero-server-id": "zot-doc2md", "zotero-api-version": "3" } });
      }
      if (u.includes("/collections?")) {
        return Response.json([{ key: "COL12345", data: { name: "Photocatalysis", parentCollection: false } }]);
      }
      if (u.includes("/items/top")) {
        return Response.json([
          {
            key: "ZITEM001",
            data: {
              key: "ZITEM001",
              itemType: "journalArticle",
              title: "Single Atom Ni Photocatalyst",
              creators: [
                { creatorType: "author", firstName: "Sen", lastName: "Lin" },
                { creatorType: "author", firstName: "Alice", lastName: "Wang" }
              ],
              date: "2025-05",
              publicationTitle: "Advanced Materials",
              DOI: "10.1002/adma.202500001",
              collections: ["COL12345"],
              tags: [{ tag: "Ni-SAC" }]
            }
          }
        ]);
      }
      if (u.includes("/items/ZITEM001/children")) {
        return Response.json([
          {
            key: "ZATTMAIN",
            data: { key: "ZATTMAIN", itemType: "attachment", contentType: "application/pdf", title: "Full Text PDF", filename: "main.pdf" }
          },
          {
            key: "ZATTSI01",
            data: { key: "ZATTSI01", itemType: "attachment", contentType: "application/pdf", title: "Supporting Information", filename: "main-SI.pdf" }
          }
        ]);
      }
      if (u.endsWith("/items/ZATTMAIN/file")) {
        return new Response("", { status: 302, headers: { location: pathToFileURL(mainPdfPath).href } });
      }
      if (u.endsWith("/items/ZATTSI01/file")) {
        return new Response("", { status: 302, headers: { location: pathToFileURL(siPdfPath).href } });
      }
      return new Response("not found", { status: 404 });
    };

    const zotList = await call("list_zotero_pdf_items", { onlyWithPdf: true });
    assert.equal(zotList.isError, undefined);
    const zItems = zotList.structuredContent.zoteroPdfList.items;
    assert.equal(zItems.length, 1);
    assert.equal(zItems[0].itemKey, "ZITEM001");
    assert.equal(zItems[0].mainPdfPath, mainPdfPath);
    assert.equal(zItems[0].siPdfPath, siPdfPath);
    assert.match(zItems[0].suggestedFolderName, /Lin 等 - 2025 - Single Atom Ni Photocatalyst/);

    // 3. Test run_doc2md (research mode + SI + metadata binding + custom saveDir)
    const customSaveDir = join(workspace, "01-科研基石", "光催化");
    const docRes = await call("run_doc2md", {
      mode: "research",
      ocrEngine: "local_fast",
      pdfPath: mainPdfPath,
      siPdfPath,
      saveDir: customSaveDir,
      paperKey: "doi:10.1002/adma.202500001",
      zoteroItemKey: "ZITEM001",
      metadata: zItems[0].metadata
    });
    assert.equal(docRes.isError, undefined);
    assert.ok(!JSON.stringify(docRes).includes("mineru_secret_token_999"));
    const job = docRes.structuredContent.activeDoc2mdJob;
    assert.ok(job);
    assert.equal(job.status, "completed");
    assert.ok(existsSync(job.outDir));
    assert.ok(existsSync(job.siOutDir));
    assert.ok(job.stats.primaryMarkdownPath && existsSync(job.stats.primaryMarkdownPath));
    assert.equal(job.stats.mathPassed, true);
    assert.equal(job.stats.outputValidationPassed, true);
    assert.equal(job.stats.markdownCount, 4);

    const mainMdText = readFileSync(job.stats.primaryMarkdownPath, "utf8");
    assert.match(mainMdText, /doi:\s*10\.1002\/adma\.202500001/i);
    assert.match(mainMdText, /\[\[.*- SI#Figure S1\|Figure S1\]\]/);
    const siMdText = readFileSync(job.stats.siMarkdownPath, "utf8");
    assert.match(siMdText, /关联主文/);

    // Check paper evidenceMap automatically updated with doc2md_out_dir
    const ev = docRes.structuredContent.evidenceMap["doi:10.1002/adma.202500001"];
    assert.ok(ev);
    assert.equal(ev.doc2md_out_dir, job.outDir);
    assert.equal(ev.stage, "identity_checked");

    // 4. Test manage_doc2md preview & stop_preview, doctor, rebuild & slides/book modes
    const docDoctor = await call("manage_doc2md", { action: "doctor" });
    assert.equal(docDoctor.isError, undefined);
    assert.equal(docDoctor.structuredContent.doc2mdDoctor.status, "pass");

    const prevRes = await call("manage_doc2md", { action: "preview", jobId: job.jobId, openInBrowser: false });
    assert.equal(prevRes.isError, undefined);
    assert.ok(prevRes.structuredContent.previewServer?.url?.startsWith("http://127.0.0.1:"));
    const fromWorkspace = relative(workspace, prevRes.structuredContent.previewServer.outDir);
    const stopRes = await call("manage_doc2md", { action: "stop_preview", outDir: fromWorkspace });
    const cleanup = await call("manage_doc2md", { action: "stop_preview", jobId: job.jobId });
    assert.equal(cleanup.structuredContent.stoppedPreviews, 0);
    assert.equal(stopRes.isError, undefined);
    assert.equal(stopRes.structuredContent.stoppedPreviews, 1);

    // 5. Test slides mode with real .pptx generated via python-pptx
    const pptxPath = join(docsDir, "Lecture-01.pptx");
    execFileSync("python", [
      "-c",
      "import sys; from pptx import Presentation; prs = Presentation(); slide = prs.slides.add_slide(prs.slide_layouts[0]); slide.shapes.title.text = 'Photocatalysis Lecture 1'; slide.placeholders[1].text = 'Bandgap formula $E_g = 2.7\\\\text{ eV}$'; prs.save(sys.argv[1])",
      pptxPath
    ]);
    const slideRes = await call("run_doc2md", {
      mode: "slides",
      ocrEngine: "local_fast",
      pptxPath,
      saveDir: customSaveDir
    });
    assert.equal(slideRes.isError, undefined);
    const slideJob = slideRes.structuredContent.activeDoc2mdJob;
    assert.equal(slideJob.status, "completed");
    assert.ok(existsSync(slideJob.stats.primaryMarkdownPath));
    assert.match(readFileSync(slideJob.stats.primaryMarkdownPath, "utf8"), /Photocatalysis Lecture 1/);

    // 6. Test book mode
    const bookRes = await call("run_doc2md", {
      mode: "book",
      ocrEngine: "local_fast",
      pdfPath: mainPdfPath,
      saveDir: customSaveDir
    });
    assert.equal(bookRes.isError, undefined);
    assert.equal(bookRes.structuredContent.activeDoc2mdJob.status, "completed");

    // 7. Test delete job record preserves delivered Markdown
    const delRes = await call("manage_doc2md", { action: "delete", jobId: slideJob.jobId });
    assert.equal(delRes.isError, undefined);
    assert.equal(existsSync(slideJob.stats.primaryMarkdownPath), true);
  });

  await t.test("v1.9.3 regressions: PDF prefix isolation, SI empty-prefix rejection, snippet DOI isolation, doc2md re-parse/validate, cross-session rank lock & Zotero 412 child conflict", async () => {
    reset();
    process.env.SANMU_TEST_NO_BROWSER = "1";

    // 1b. Title prefix collision (first 48+ normalized chars identical, different DOI & full title) must NOT associate A's PDF with B or upload A's PDF to Zotero
    const exportDir = join(workspace, "inherited-export");
    mkdirSync(exportDir, { recursive: true });
    const sharedPrefix = "Photocatalytic Hydrogen Evolution over Single Atom Nickel on Carbon Nitride";
    const paperA = {
      paper_key: "doi:10.1234/paper-a",
      title: `${sharedPrefix}: Part 1 Mechanism`,
      year: 2025,
      identifiers: { doi: ["10.1234/paper-a"] },
      authors: [{ name: "Alice Lee" }]
    };
    const paperB = {
      paper_key: "doi:10.1234/paper-b",
      title: `${sharedPrefix}: Part 2 Synthesis`,
      year: 2025,
      identifiers: { doi: ["10.1234/paper-b"] },
      authors: [{ name: "Bob Chen" }]
    };
    const pdfAPath = join(exportDir, `2025-${sharedPrefix} Part 1.pdf`);
    writePdf(pdfAPath, `${paperA.title} DOI: 10.1234/paper-a`);
    json(join(data, "state.json"), {
      evidenceMap: { "doi:10.1234/paper-a": { stage: "file_obtained", pdfPath: pdfAPath } },
      basket: []
    });
    makeRun("prefix-collision-run", [paperA, paperB]);
    const panel1 = (await call("open_panel", { runId: "prefix-collision-run" })).structuredContent;
    const enrichedA = panel1.activeRun.papers.find((p) => p.paper_key === "doi:10.1234/paper-a");
    const enrichedB = panel1.activeRun.papers.find((p) => p.paper_key === "doi:10.1234/paper-b");
    assert.equal(enrichedA.local_pdf_path, pdfAPath);
    assert.equal(enrichedA.handoff_stage, "file_obtained");
    assert.equal(enrichedB.local_pdf_path, null);
    assert.equal(enrichedB.handoff_stage, "discovered");

    // Also test unrecorded PDF in exportDir with Paper A's first-page text: Paper B still must NOT auto-attach it on save_to_zotero
    json(join(data, "state.json"), { evidenceMap: {}, basket: [] });
    let uploadedAttachmentCount = 0;
    let childNoteStatus = 204;
    let parentDeletedCount = 0;
    const zParent = () => ({
      key: "ZPRNT234",
      version: 21,
      data: {
        itemType: "journalArticle",
        title: paperB.title,
        DOI: "10.1234/paper-b",
        tags: [{ tag: "sanmu-paper-search" }]
      }
    });
    const zNote = () => ({
      key: "ZNOTE567",
      version: 22,
      data: {
        itemType: "note",
        parentItem: "ZPRNT234",
        note: "<p>Test note</p>",
        tags: []
      }
    });
    fetchImpl = async (raw, options = {}) => {
      const u = new URL(raw);
      const resp = (obj, status = 200) =>
        new Response(JSON.stringify(obj), {
          status,
          headers: { "Zotero-Server-ID": "fixture-server", "Zotero-API-Version": "3" }
        });
      if (u.pathname === "/api/") return resp({});
      if (u.pathname.endsWith("/collections")) return resp([]);
      if (u.pathname === "/api/local/authorize") return resp({ key: "FAKE_ZOTERO_WRITE_KEY", remember: true });
      if (u.pathname.endsWith("/ZPRNT234/children")) return resp([zNote()]);
      if (options.method === "DELETE" && u.pathname.endsWith("/ZNOTE567")) {
        return new Response(null, { status: childNoteStatus });
      }
      if (options.method === "DELETE" && u.pathname.endsWith("/ZPRNT234")) {
        parentDeletedCount++;
        return new Response(null, { status: 204 });
      }
      if (u.pathname.endsWith("/ZPRNT234")) return resp(zParent());
      if (u.pathname.endsWith("/ZNOTE567")) return resp(zNote());
      if (options.method === "POST" && u.pathname.endsWith("/items")) {
        const bodyArr = JSON.parse(options.body);
        if (bodyArr[0].itemType === "attachment") {
          uploadedAttachmentCount++;
          return resp({ successful: { "0": { key: "ZATT2345", version: 23, data: bodyArr[0] } } });
        }
        if (bodyArr[0].itemType === "note") {
          return resp({ successful: { "0": zNote() } });
        }
        return resp({ successful: { "0": zParent() } });
      }
      return resp([]);
    };

    const saveB = await call("manage_basket", {
      action: "save_to_zotero",
      paper: { ...paperB, user_note: "Test note" }
    });
    assert.equal(saveB.isError, undefined);
    assert.equal(uploadedAttachmentCount, 0);
    assert.equal(saveB.structuredContent.zoteroSaveResult.pdfAttached, false);

    // 7. Zotero child note DELETE conflict (412 Precondition Failed) must abort before deleting parent and keep undo record
    childNoteStatus = 412;
    const undoConflict = await call("manage_basket", { action: "undo_zotero_save", zoteroItemKey: "ZPRNT234" });
    expectError(undoConflict, /412/);
    assert.equal(parentDeletedCount, 0);
    assert.ok(JSON.parse(readFileSync(join(data, "state.json"), "utf8")).zoteroImports.ZPRNT234);

    // When child note DELETE succeeds (204), parent is deleted and undo record is cleaned up
    childNoteStatus = 204;
    const undoOk = await call("manage_basket", { action: "undo_zotero_save", zoteroItemKey: "ZPRNT234" });
    assert.equal(undoOk.isError, undefined);
    assert.equal(parentDeletedCount, 1);
    assert.equal(JSON.parse(readFileSync(join(data, "state.json"), "utf8")).zoteroImports.ZPRNT234, undefined);

    // 1c. Automatic SI detection rejects empty stripped prefix ("Supplement.pdf") and picks exact "Study-A-SI.pdf"
    const siTestDir = join(workspace, "si-match-test");
    mkdirSync(siTestDir, { recursive: true });
    const studyA = join(siTestDir, "Study-A.pdf");
    const studyASi = join(siTestDir, "Study-A-SI.pdf");
    const genericSuppl = join(siTestDir, "Supplement.pdf");
    writePdf(studyA, "Main Study A. See Figure S1.");
    writePdf(studyASi, "Correct Supporting Information for Study A. Figure S1 data.");
    writePdf(genericSuppl, "Unrelated generic Supplement file.");
    process.env.SANMU_TEST_PICK_PATH = studyA;
    const pickedSi = await call("pick_system_path", { mode: "file", filter: "pdf" });
    delete process.env.SANMU_TEST_PICK_PATH;
    assert.equal(pickedSi.structuredContent.siblingSiPdfPath, studyASi);

    // 2 (JS side). Serper Google Scholar snippet DOI is kept as extracted_dois/candidate_dois clue, never candidate_paper.identifiers.doi
    const gsSnippetDir = makeRun("gs-snippet-run", []);
    json(join(gsSnippetDir, "results.json"), {
      type: "scholar",
      results: [
        {
          type: "scholar",
          data: {
            title: "Review of Protein Folding",
            link: "https://example.org/review-protein",
            snippet: "Discusses AlphaFold (10.1038/s41586-021-03819-2) in detail."
          }
        }
      ]
    });
    const gsSc = (await call("open_panel", { runId: "gs-snippet-run" })).structuredContent;
    const rawItem0 = gsSc.activeRun.results[0];
    assert.deepEqual(rawItem0.extracted_dois, ["10.1038/s41586-021-03819-2"]);
    assert.equal(rawItem0.candidate_paper.identifiers.doi, undefined);
    assert.deepEqual(rawItem0.candidate_paper.candidate_dois, ["10.1038/s41586-021-03819-2"]);

    // 4 & 5. Same-name doc2md re-parse (Alpha -> Beta), hand-edit build_failed propagation, and standalone validate with broken image & invalid KaTeX
    const reparseDir = join(workspace, "reparse-docs");
    const reparseOutRoot = join(workspace, "reparse-kb");
    mkdirSync(reparseDir, { recursive: true });
    const reparsePdf = join(reparseDir, "Reparse-Study.pdf");
    writePdf(reparsePdf, "Alpha body text with valid formula $a + b = c$.");

    const run1 = await call("run_doc2md", {
      mode: "research",
      ocrEngine: "local_fast",
      pdfPath: reparsePdf,
      saveDir: reparseOutRoot,
      paperKey: "doi:10.1234/reparse-1"
    });
    assert.equal(run1.isError, undefined);
    const job1 = run1.structuredContent.activeDoc2mdJob;
    assert.equal(job1.status, "completed");
    assert.match(readFileSync(job1.stats.primaryMarkdownPath, "utf8"), /Alpha body text/);

    // Modify PDF from Alpha to Beta and re-parse to the same output directory -> reuses ownership state and updates to Beta
    writePdf(reparsePdf, "Beta updated body text with valid formula $x + y = z$.");
    const run2 = await call("run_doc2md", {
      mode: "research",
      ocrEngine: "local_fast",
      pdfPath: reparsePdf,
      saveDir: reparseOutRoot,
      paperKey: "doi:10.1234/reparse-1"
    });
    assert.equal(run2.isError, undefined);
    const job2 = run2.structuredContent.activeDoc2mdJob;
    assert.equal(job2.status, "completed");
    assert.equal(job2.outDir, job1.outDir);
    assert.match(readFileSync(job2.stats.primaryMarkdownPath, "utf8"), /Beta updated body text/);

    // Hand-edit the generated Markdown file, then attempt rebuild -> must fail with build_failed and NOT report completed
    const mdBeforeFail = readFileSync(job2.stats.primaryMarkdownPath, "utf8");
    writeFileSync(
      job2.stats.primaryMarkdownPath,
      mdBeforeFail + "\n\n![BrokenImage](images/nonexistent-broken.png)\n\n$$\\invalidKatexCommandXYZ{1}$$\n",
      "utf8"
    );
    const rebuildFail = await call("manage_doc2md", { action: "rebuild", jobId: job2.jobId });
    expectError(rebuildFail, /人工修改|build_failed/);

    // Also if a new paperKey attempts run_doc2md into the hand-edited folder with explicit outputFolderName, it must fail and NOT bind evidenceMap
    const runFailBind = await call("run_doc2md", {
      mode: "research",
      ocrEngine: "local_fast",
      pdfPath: reparsePdf,
      saveDir: reparseOutRoot,
      outputFolderName: "Reparse-Study",
      paperKey: "doi:10.1234/should-not-bind"
    });
    expectError(runFailBind);
    const stateAfterFail = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
    assert.equal(stateAfterFail.evidenceMap["doi:10.1234/should-not-bind"], undefined);

    // 5. Standalone validate (both with jobId and with outDir only) reads fresh validation & math reports instead of stale build report
    const valWithJob = await call("manage_doc2md", { action: "validate", jobId: job2.jobId });
    assert.equal(valWithJob.isError, undefined);
    const vStats1 = valWithJob.structuredContent.validationStats;
    assert.equal(vStats1.outputValidationPassed, false);
    assert.equal(vStats1.mathPassed, false);
    assert.equal(vStats1.mathErrors, 1);
    assert.ok(vStats1.warnings.some((w) => w.includes("nonexistent-broken.png")));
    assert.ok(vStats1.warnings.some((w) => w.includes("公式校验告警")));

    const valOutDirOnly = await call("manage_doc2md", { action: "validate", outDir: job2.outDir });
    assert.equal(valOutDirOnly.isError, undefined);
    const vStats2 = valOutDirOnly.structuredContent.validationStats;
    assert.equal(vStats2.outputValidationPassed, false);
    assert.equal(vStats2.mathPassed, false);
    assert.equal(vStats2.mathErrors, 1);

    // 6. Cross-session concurrent state update: Session A awaits lookup_venue_rank while Session B adds to basket
    const slowRankRun = makeRun("slow-rank-run", [paper("rank-target", "Rank Target Paper")]);
    const rankEntries = ["run.json", "papers.json"].map((p) => {
      const b = readFileSync(join(slowRankRun, p));
      return { path: p, sha256: createHash("sha256").update(b).digest("hex"), size: b.length };
    });
    json(join(slowRankRun, "manifest.json"), { algorithm: "sha256", files: rankEntries });

    const secondServer = await import(`${pathToFileURL(serverPath).href}?session=b`);
    const rankPromise = call("lookup_venue_rank", {
      venues: ["slow", "Advanced Materials"],
      runId: "slow-rank-run",
      preserveActiveRun: false
    });
    await new Promise((r) => setTimeout(r, 25));
    const basketAddRes = await secondServer.handleRequest({
      jsonrpc: "2.0",
      id: 999,
      method: "tools/call",
      params: {
        name: "manage_basket",
        arguments: { action: "add", paper: paper("session-b-saved", "Session B Saved Paper") }
      }
    });
    assert.equal(basketAddRes.result.isError, undefined);
    const rankDone = await rankPromise;
    assert.equal(rankDone.isError, undefined);
    const finalSharedState = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
    assert.ok(finalSharedState.basket.some((bp) => bp.paper_key === "doi:10.1234/session-b-saved"));
  });

  await t.test("v1.12.0 P0/P1: zero http://arxiv.org literal, import_local_pdf, export_files (.bib/.ris/.csv/.md/.svg), sanitized backup/restore, storage_info/prune & cancel", async () => {
    reset();
    // 1. Security scan check: assembled bundle contains no plaintext http://arxiv.org/ literal
    const bundleSource = readFileSync(serverPath, "utf8");
    assert.equal(bundleSource.includes("http://arxiv.org/"), false);

    // 2. import_local_pdf archives an explicit local PDF without creating a duplicate runs/<id>/paper.pdf
    const srcPdfDir = join(workspace, "manual-pdfs");
    const destPdfDir = join(workspace, "archived-pdfs");
    mkdirSync(srcPdfDir, { recursive: true });
    const manualPdf = join(srcPdfDir, "custom-study.pdf");
    writeFileSync(manualPdf, "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "latin1");
    const impRes = await call("resolve_oa_and_pdf", {
      action: "import_local_pdf",
      localPdfPath: manualPdf,
      doi: "10.1234/manual-pdf",
      title: "Manual Local Study",
      year: 2026,
      paperKey: "doi:10.1234/manual-pdf",
      saveDir: destPdfDir
    });
    assert.equal(impRes.isError, undefined);
    const impInfo = impRes.structuredContent.lastDownload;
    assert.ok(existsSync(impInfo.pdfPath));
    assert.equal(existsSync(join(impInfo.outDir, "paper.pdf")), false);

    // 3. export_files (.bib, .ris, .csv with BOM, .md, .svg) with tag filtering
    const pA = { ...paper("exp-a", "Catalysis Study A"), user_tags: ["catalysis"], user_note: "Key baseline" };
    const pB = { ...paper("exp-b", "Battery Study B"), user_tags: ["battery"] };
    await call("manage_basket", { action: "add", papers: [pA, pB] });
    const expDir = join(workspace, "exports-v112");
    for (const [format, ext] of [["bibtex", ".bib"], ["ris", ".ris"], ["csv", ".csv"], ["markdown", ".md"]]) {
      const expRes = await call("manage_basket", { action: "export_files", format, tag: "catalysis", saveDir: expDir });
      assert.equal(expRes.isError, undefined);
      const outPath = expRes.structuredContent.exportResult.exportedPath;
      assert.ok(outPath.endsWith(ext));
      assert.equal(expRes.structuredContent.exportResult.count, 1);
      const body = readFileSync(outPath, "utf8");
      assert.ok(body.includes("Catalysis Study A"));
      assert.ok(!body.includes("Battery Study B"));
      if (format === "csv") assert.equal(body.charCodeAt(0), 0xFEFF);
    }
    const svgRes = await call("manage_basket", {
      action: "export_files",
      format: "svg",
      svgContent: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="10"/></svg>',
      saveDir: expDir
    });
    assert.equal(svgRes.isError, undefined);
    assert.ok(svgRes.structuredContent.exportResult.exportedPath.endsWith(".svg"));

    // 4. export_backup omits all API keys & import_backup restores basket/evidence safely
    await call("save_config", { exaApiKey: "secret-exa-never-backup", exportSubdir: "custom-exports" });
    const bkRes = await call("manage_basket", { action: "export_backup", saveDir: expDir });
    assert.equal(bkRes.isError, undefined);
    const bkPath = bkRes.structuredContent.backupResult.exportedPath;
    const bkText = readFileSync(bkPath, "utf8");
    assert.equal(bkText.includes("secret-exa-never-backup"), false);
    await call("manage_basket", { action: "clear" });
    const impBk = await call("manage_basket", { action: "import_backup", backupPath: bkPath });
    assert.equal(impBk.isError, undefined);
    assert.equal(impBk.structuredContent.restoreResult.basketAdded, 2);
    assert.equal(impBk.structuredContent.basket.length, 2);

    // 5. manage_runs storage_info & prune preserve basket while reclaiming older run dirs
    makeRun("prune-run-1", [paper("pr1")]);
    makeRun("prune-run-2", [paper("pr2")]);
    makeRun("prune-run-3", [paper("pr3")]);
    const stRes = await call("manage_runs", { operation: "storage_info" });
    assert.equal(stRes.isError, undefined);
    assert.ok(stRes.structuredContent.storage.runsCount >= 3);
    const prRes = await call("manage_runs", { operation: "prune", keepCount: 1 });
    assert.equal(prRes.isError, undefined);
    assert.ok(prRes.structuredContent.pruneResult.deletedCount >= 2);
    assert.equal(prRes.structuredContent.basket.length, 2);

    // 6. manage_doc2md cancel on non-running job reports cleanly without throwing
    const fakeJobDir = join(data, "doc2md-jobs", "doc2md-cancel-test");
    mkdirSync(fakeJobDir, { recursive: true });
    json(join(fakeJobDir, "job-meta.json"), { jobId: "doc2md-cancel-test", status: "completed", phase: "completed", title: "Done Job", outDir: expDir });
    const cancelRes = await call("manage_doc2md", { action: "cancel", jobId: "doc2md-cancel-test" });
    assert.equal(cancelRes.isError, undefined);
    assert.equal(cancelRes.structuredContent.canceledDoc2mdJobId, null);
  });

  await t.test("P2 defaults, legacy vault auto-detection, state single-copy migration and proxy redaction", async () => {
    reset();
    const prevExp = process.env.USER_CONFIG_EXPORT_SUBDIR;
    const prevDoc = process.env.USER_CONFIG_DOC2MD_SUBDIR;
    const prevProxy = process.env.HTTPS_PROXY;
    try {
      delete process.env.USER_CONFIG_EXPORT_SUBDIR;
      delete process.env.USER_CONFIG_DOC2MD_SUBDIR;
      // 1. Fresh workspace uses universal public-market defaults (sanmu-library/*)
      const fresh = await call("open_panel", {});
      assert.equal(fresh.structuredContent.settings.exportSubdir, "sanmu-library/papers");
      assert.equal(fresh.structuredContent.settings.doc2mdSubdir, "sanmu-library/notes");

      // 2. Existing legacy inbox workspace automatically keeps legacy Chinese inbox paths
      mkdirSync(join(workspace, "00-收件箱-待整理"), { recursive: true });
      const legacy = await call("open_panel", {});
      assert.equal(legacy.structuredContent.settings.exportSubdir, "00-收件箱-待整理/文献检索");
      assert.equal(legacy.structuredContent.settings.doc2mdSubdir, "00-收件箱-待整理/文献解析");

      // 3. Legacy state.json containing only `evidence` migrates cleanly into single-copy `evidenceMap`
      json(join(data, "state.json"), {
        basket: [{ paper_key: "doi:10.1000/legacy", title: "Legacy Paper", identifiers: { doi: ["10.1000/legacy"] } }],
        evidence: { "doi:10.1000/legacy": { user_tags: ["迁移课题"], user_note: "旧版笔记" } }
      });
      const migrated = await call("manage_basket", { action: "add", paper: { title: "Second", identifiers: { doi: ["10.1000/second"] } } });
      assert.equal(migrated.isError, undefined);
      const savedOnDisk = JSON.parse(readFileSync(join(data, "state.json"), "utf8"));
      assert.equal(savedOnDisk.evidence, undefined);
      assert.deepEqual(savedOnDisk.evidenceMap["doi:10.1000/legacy"].user_tags, ["迁移课题"]);

      // 4. Proxy URL credentials are stripped from configStatus.network_proxy
      process.env.HTTPS_PROXY = "http://user:supersecretpass@127.0.0.1:7890";
      const proxied = await call("open_panel", {});
      const np = proxied.structuredContent.configStatus.network_proxy;
      assert.equal(np.configured, true);
      assert.ok(np.source.includes("127.0.0.1:7890"));
      assert.equal(np.source.includes("supersecretpass"), false);
    } finally {
      if (prevExp === undefined) delete process.env.USER_CONFIG_EXPORT_SUBDIR;
      else process.env.USER_CONFIG_EXPORT_SUBDIR = prevExp;
      if (prevDoc === undefined) delete process.env.USER_CONFIG_DOC2MD_SUBDIR;
      else process.env.USER_CONFIG_DOC2MD_SUBDIR = prevDoc;
      if (prevProxy === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = prevProxy;
    }
  });
});
