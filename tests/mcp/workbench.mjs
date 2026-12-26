import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { normalizePanel } from "../../src/shared/panel-model.mjs";
import { groupIndex, command } from "../../src/panel/modules/workbench.mjs";

test("canonical values retain zero and preserve historical aliases", () => {
  const panel = normalizePanel({
    recentRuns: [{ paperCount: 0, resultCount: 10, createdAt: "bad", timestamp: "2025-01-02" }, { count: "3" }],
    doc2mdJobs: [{ jobId: "a", input: { pdfPath: "C:\\x\\a.pdf" }, progress: { currentPage: 5, extractedPages: 0 } }]
  });
  assert.equal(panel.recentRuns[0].count, 0);
  assert.equal(panel.recentRuns[0].createdAt, "2025-01-02T00:00:00.000Z");
  assert.equal(panel.recentRuns[1].count, 3);
  assert.equal(panel.doc2mdJobs[0].progress.extractedPages, 0);
  assert.equal(panel.doc2mdJobs[0].title, "a.pdf");
  assert.deepEqual(normalizePanel(panel), panel);
  assert.equal(groupIndex("quartile", { paper: { venue_rank: { jcr: "JCR Q3" } } }), 2);
  assert.equal(groupIndex("year", { year: 2024 }), 1);
  assert.equal(groupIndex("saved", { inBasket: true }), 0);
  for (const event of [{ isComposing: true }, { ctrlKey: true }, { target: { isContentEditable: true } }]) {
    assert.equal(command({ key: "s", ...event }), "");
  }
});

test("workspace preferences, history index, reading notes and bounded local previews", async t => {
  const root = mkdtempSync(join(tmpdir(), "sanmu-panel-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  Object.assign(process.env, {
    SANMU_DATA_DIR: root, SANMU_PREFERENCES_DIR: join(root, "prefs"), SANMU_WORKSPACE_ROOT: root,
    SANMU_DISABLE_SCIVERSE_CRED_FILE: "1"
  });
  const { handleRequest } = await import("../../scripts/mcp-server.mjs");
  const call = async (name, args) => (await handleRequest({ jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name, arguments: args } })).result.structuredContent;
  const json = (path, data) => writeFileSync(path, JSON.stringify(data));
  assert.ok((await call("save_config", { uiPalette: "bogus" })).error);
  assert.equal((await call("save_config", { uiPalette: "pine" })).appearance.uiPalette, "pine");
  assert.equal(existsSync(join(root, "config.json")), false);
  const { getEffectiveConfig } = await import("../../src/mcp/config.mjs");
  const { requestScope } = await import("../../src/mcp/runtime-context.mjs");
  assert.equal(getEffectiveConfig().settings.uiPalette, "pine");
  assert.equal(requestScope.run({ root: join(root, "other") }, () => getEffectiveConfig().settings.uiPalette), null);
  const paper = { paper_key: "doi:10.1000/test", title: "Water splitting", identifiers: { doi: ["10.1000/test"] } };
  for (let i = 0; i < 39; i++) {
    const dir = join(root, "runs", "run-" + i);
    mkdirSync(dir);
    json(join(dir, "papers.json"), i < 2 ? [paper] : []);
  }
  const search = query => call("manage_runs", { operation: "search", query });
  json(join(root, "state.json"), { evidenceMap: { [paper.paper_key]: { user_tags: ["光催化"], user_note: "氢气" } } });
  assert.equal((await search("光催化 氢气 WATER")).history.total, 1);
  const updated = await call("manage_basket", { action: "update_evidence", paperKey: paper.paper_key, readingNote: "实验结论" });
  assert.equal(updated.evidenceMap[paper.paper_key].user_note, "氢气");
  assert.equal((await search("实验结论")).history.total, 1);
  for (const id of [0, 1]) rmSync(join(root, "runs", "run-" + id), { recursive: true });
  assert.equal((await search("氢气")).history.total, 0);
  const job = join(root, "doc2md-jobs", "test");
  const outDir = join(root, "out");
  mkdirSync(job);
  mkdirSync(outDir);
  const primaryMarkdownPath = join(outDir, "article.md");
  const meta = { jobId: "test", status: "completed", outDir, stats: { primaryMarkdownPath } };
  json(join(job, "job-meta.json"), meta);
  writeFileSync(primaryMarkdownPath, "# Text\n![](one.png)\n![](../outside.png)\n![](https://invalid.example/x.png)\n" + "A".repeat(30000));
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  writeFileSync(join(outDir, "one.png"), png);
  writeFileSync(join(root, "outside.png"), png);
  const preview = () => call("manage_doc2md", { action: "excerpt", jobId: "test" });
  const { excerpt } = await preview();
  assert.equal(excerpt.figures.length, 1);
  assert.equal(excerpt.truncated, true);
  assert.equal(excerpt.markdown.length, 24576);
  meta.stats.primaryMarkdownPath = join(root, "outside.md");
  writeFileSync(meta.stats.primaryMarkdownPath, "not an output");
  json(join(job, "job-meta.json"), meta);
  assert.ok((await preview()).error);
});
