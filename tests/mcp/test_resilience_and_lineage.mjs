import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startMcpServer } from "../zcode-paper-search/mcp-driver.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, "../..");
const serverPath = join(rootDir, "scripts/mcp-server.mjs");
const fixturePy = join(rootDir, "tests/zcode-paper-search/mcp-python-fixture.py");

function createIsolatedEnv(t) {
  const base = mkdtempSync(join(tmpdir(), "sanmu-resilience-"));
  const closers = [];
  t.after(async () => {
    for (const close of closers.reverse()) {
      await close();
    }
    rmSync(base, { recursive: true, force: true });
  });
  const plugin = join(base, "plugin");
  const data = join(base, "data");
  const workspace = join(base, "workspace");
  mkdirSync(join(plugin, "scripts"), { recursive: true });
  mkdirSync(join(plugin, "assets"), { recursive: true });
  mkdirSync(join(data, "runs"), { recursive: true });
  mkdirSync(join(data, "doc2md-jobs"), { recursive: true });
  mkdirSync(workspace, { recursive: true });
  copyFileSync(serverPath, join(plugin, "scripts/mcp-server.mjs"));
  copyFileSync(fixturePy, join(plugin, "scripts/paper_search.py"));
  copyFileSync(fixturePy, join(plugin, "scripts/fetch_pdf.py"));
  writeFileSync(join(plugin, "assets/panel.html"), "<!doctype html><title>Resilience Fixture</title>");

  const env = {
    SANMU_PLUGIN_ROOT: plugin,
    SANMU_DATA_DIR: data,
    SANMU_WORKSPACE_ROOT: workspace,
    SANMU_DISABLE_SCIVERSE_CRED_FILE: "1",
    USER_CONFIG_ZOTERO_URL: "http://127.0.0.1:1"
  };
  const track = (closeFn) => { closers.push(closeFn); };
  return { base, plugin, data, workspace, env, track, server: join(plugin, "scripts/mcp-server.mjs") };
}

test("cross-process doc2md lease protects active jobs and reconciles crashed owners", async (t) => {
  const ctx = createIsolatedEnv(t);
  const jobId = "doc2md-research-crossproc-1";
  const jobDir = join(ctx.data, "doc2md-jobs", jobId);
  mkdirSync(jobDir, { recursive: true });
  writeFileSync(
    join(jobDir, "job-meta.json"),
    JSON.stringify({
      jobId,
      mode: "research",
      ocrEngine: "local_fast",
      title: "Cross-process job",
      status: "running",
      phase: "ocr",
      phaseLabel: "Running in another MCP process",
      createdAt: new Date().toISOString(),
      outDir: join(ctx.workspace, "out"),
      progress: { totalFiles: 1, doneFiles: 0, extractedPages: 2, totalPages: 10, canResume: false }
    })
  );

  // Spawn a real separate Node process to act as the live cross-process lease owner.
  const sleeper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore", windowsHide: true });
  ctx.track(() => { try { sleeper.kill("SIGKILL"); } catch {} });
  assert.ok(sleeper.pid > 0);
  writeFileSync(
    join(jobDir, ".job-lease.json"),
    JSON.stringify({
      jobId,
      pid: sleeper.pid,
      host: hostname(),
      ownerToken: "foreign-owner-token",
      startedAt: Date.now(),
      heartbeatAt: Date.now(),
      leaseMs: 30000
    })
  );

  const client = startMcpServer(ctx.server, { cwd: ctx.workspace, env: ctx.env });
  ctx.track(() => client.close());

  // 1. Live cross-process owner blocks delete and clear_all, and resume does not duplicate work.
  const delBlocked = await client.request("tools/call", { name: "manage_doc2md", arguments: { action: "delete", jobId } });
  assert.equal(delBlocked.result.isError, true);
  assert.equal(delBlocked.result.structuredContent.error.kind, "job_active");
  assert.equal(existsSync(jobDir), true);

  const clearBlocked = await client.request("tools/call", { name: "manage_doc2md", arguments: { action: "clear_all" } });
  assert.equal(clearBlocked.result.isError, undefined);
  assert.equal(clearBlocked.result.structuredContent.clearedDoc2mdCount, 0);
  assert.equal(existsSync(jobDir), true);

  const resumeSkipped = await client.request("tools/call", { name: "manage_doc2md", arguments: { action: "resume", jobId } });
  assert.equal(resumeSkipped.result.isError, undefined);
  assert.match(resumeSkipped.result.content[0].text, /正在后台运行中/);

  // 2. Kill the foreign owner process -> next status read reconciles the crashed job as interrupted & resumable.
  await new Promise((resolveExit) => {
    sleeper.once("exit", resolveExit);
    sleeper.kill("SIGKILL");
  });

  const reconciled = await client.request("tools/call", { name: "manage_doc2md", arguments: { action: "status", jobId } });
  const job = reconciled.result.structuredContent.activeDoc2mdJob;
  assert.equal(job.status, "failed");
  assert.equal(job.phase, "interrupted");
  assert.equal(job.progress.canResume, true);
  assert.equal(existsSync(join(jobDir, ".job-lease.json")), false);

  // 3. Reconciled dead job can now be cleanly deleted.
  const delOk = await client.request("tools/call", { name: "manage_doc2md", arguments: { action: "delete", jobId } });
  assert.equal(delOk.result.isError, undefined);
  assert.equal(existsSync(jobDir), false);
});

test("dual-file run WAL rolls forward interrupted manifest swap and rolls back pre-swap crash", async (t) => {
  const ctx = createIsolatedEnv(t);
  const client = startMcpServer(ctx.server, { cwd: ctx.workspace, env: ctx.env });
  ctx.track(() => client.close());

  // Case A: Crash AFTER papers.json swap, BEFORE manifest.json swap -> roll forward!
  const runForward = "wal-forward-1";
  const dirA = join(ctx.data, "runs", runForward);
  mkdirSync(dirA, { recursive: true });
  const oldPapers = Buffer.from(JSON.stringify([{ title: "Old" }], null, 2) + "\n", "utf8");
  const newPapers = Buffer.from(JSON.stringify([{ title: "Enriched", venue_rank: { jcr: "Q1" } }], null, 2) + "\n", "utf8");
  const oldHash = createHash("sha256").update(oldPapers).digest("hex");
  const newHash = createHash("sha256").update(newPapers).digest("hex");

  writeFileSync(join(dirA, "run.json"), JSON.stringify({ command: "search", status: "success", query: { text: "wal" } }));
  writeFileSync(join(dirA, "papers.json"), newPapers); // already swapped!
  writeFileSync(join(dirA, "manifest.json"), JSON.stringify({
    algorithm: "sha256",
    files: [{ path: "papers.json", sha256: oldHash, size: oldPapers.length }]
  }));
  const stagedManifest = "manifest.json.dead.tx-next";
  writeFileSync(join(dirA, stagedManifest), JSON.stringify({
    algorithm: "sha256",
    files: [{ path: "papers.json", sha256: newHash, size: newPapers.length }]
  }));
  writeFileSync(join(dirA, ".tx-journal.json"), JSON.stringify({
    version: 1,
    pid: 99999999,
    host: hostname(),
    target: "papers.json",
    prevSha256: oldHash,
    nextSha256: newHash,
    nextSize: newPapers.length,
    stagedTarget: "papers.json.dead.tx-next",
    stagedManifest,
    createdAt: new Date().toISOString()
  }));

  const loadA = await client.request("tools/call", { name: "manage_runs", arguments: { operation: "load", runId: runForward } });
  assert.equal(loadA.result.isError, undefined);
  assert.equal(existsSync(join(dirA, ".tx-journal.json")), false);
  assert.equal(existsSync(join(dirA, stagedManifest)), false);
  const manifestAfterA = JSON.parse(readFileSync(join(dirA, "manifest.json"), "utf8"));
  assert.equal(manifestAfterA.files[0].sha256, newHash);
  assert.equal(manifestAfterA.files[0].size, newPapers.length);
  assert.equal(loadA.result.structuredContent.activeRun.files.some((f) => f.path.includes(".tx-")), false);

  // Case B: Crash BEFORE papers.json swap -> roll back cleanly!
  const runRollback = "wal-rollback-1";
  const dirB = join(ctx.data, "runs", runRollback);
  mkdirSync(dirB, { recursive: true });
  writeFileSync(join(dirB, "run.json"), JSON.stringify({ command: "search", status: "success", query: { text: "rb" } }));
  writeFileSync(join(dirB, "papers.json"), oldPapers); // still old!
  writeFileSync(join(dirB, "manifest.json"), JSON.stringify({
    algorithm: "sha256",
    files: [{ path: "papers.json", sha256: oldHash, size: oldPapers.length }]
  }));
  writeFileSync(join(dirB, "papers.json.dead.tx-next"), newPapers);
  writeFileSync(join(dirB, stagedManifest), JSON.stringify({
    algorithm: "sha256",
    files: [{ path: "papers.json", sha256: newHash, size: newPapers.length }]
  }));
  writeFileSync(join(dirB, ".tx-journal.json"), JSON.stringify({
    version: 1,
    pid: 99999999,
    host: hostname(),
    target: "papers.json",
    prevSha256: oldHash,
    nextSha256: newHash,
    nextSize: newPapers.length,
    stagedTarget: "papers.json.dead.tx-next",
    stagedManifest,
    createdAt: new Date().toISOString()
  }));

  const loadB = await client.request("tools/call", { name: "manage_runs", arguments: { operation: "load", runId: runRollback } });
  assert.equal(loadB.result.isError, undefined);
  assert.equal(existsSync(join(dirB, ".tx-journal.json")), false);
  assert.equal(existsSync(join(dirB, "papers.json.dead.tx-next")), false);
  assert.equal(existsSync(join(dirB, stagedManifest)), false);
  const manifestAfterB = JSON.parse(readFileSync(join(dirB, "manifest.json"), "utf8"));
  assert.equal(manifestAfterB.files[0].sha256, oldHash);
  assert.deepEqual(readFileSync(join(dirB, "papers.json")), oldPapers);
});

test("search path runLineage persists across MCP restarts and prunes without relinking grandchildren", async (t) => {
  const ctx = createIsolatedEnv(t);
  const client1 = startMcpServer(ctx.server, { cwd: ctx.workspace, env: ctx.env });
  let rootId, childId, grandId;
  try {
    const rootRes = await client1.request("tools/call", {
      name: "search_papers",
      arguments: { query: "photocatalysis" }
    });
    rootId = rootRes.result.structuredContent.activeRun.runId;

    const childRes = await client1.request("tools/call", {
      name: "explore_related",
      arguments: {
        id: "10.1234/fixture",
        relation: "references",
        preserveActiveRun: true,
        parentRunId: rootId,
        originMeta: { label: "参考文献", title: "Seed Paper" }
      }
    });
    childId = childRes.result.structuredContent.subRun.runId;
    assert.deepEqual(childRes.result.structuredContent.runLineage[childId], {
      parentId: rootId,
      label: "参考文献",
      title: "Seed Paper"
    });

    const grandRes = await client1.request("tools/call", {
      name: "search_author",
      arguments: {
        provider: "openalex",
        query: "Alice Lee",
        preserveActiveRun: true,
        parentRunId: childId,
        originMeta: { label: "学者", title: "Alice Lee", provider: "openalex" }
      }
    });
    grandId = grandRes.result.structuredContent.subRun.runId;
    assert.equal(grandRes.result.structuredContent.runLineage[grandId].parentId, childId);
  } finally {
    await client1.close();
  }

  // Restart a brand new MCP process -> persisted runLineage must survive!
  const client2 = startMcpServer(ctx.server, { cwd: ctx.workspace, env: ctx.env });
  ctx.track(() => client2.close());

  const reopened = await client2.request("tools/call", { name: "open_panel", arguments: {} });
  const lineage = reopened.result.structuredContent.runLineage;
  assert.equal(lineage[childId]?.parentId, rootId);
  assert.equal(lineage[grandId]?.parentId, childId);
  assert.equal(existsSync(join(ctx.data, "state.json.bak")), true);

  // Deleting middle parent breaks grandchild edge without relinking grandchild to root.
  const delMiddle = await client2.request("tools/call", {
    name: "manage_runs",
    arguments: { operation: "delete", runId: childId }
  });
  assert.equal(delMiddle.result.structuredContent.runLineage[childId], undefined);
  assert.equal(delMiddle.result.structuredContent.runLineage[grandId], undefined);

  // Corrupt state.json reports structured corrupt_data error and mentions .bak without wiping data.
  writeFileSync(join(ctx.data, "state.json"), "{broken json");
  const corrupt = await client2.request("tools/call", { name: "open_panel", arguments: {} });
  assert.equal(corrupt.result.isError, true);
  assert.equal(corrupt.result.structuredContent.error.kind, "corrupt_data");
  assert.match(corrupt.result.content[0].text, /state\.json\.bak/);
});
