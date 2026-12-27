import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { computePaperKey, countNormalizedResults, normalizeAffiliationsList, normalizeGraphNodeId, samePaperIdentity } from "./paper-identity.mjs";
import { createEnrichContext, enrichPapersList, normalizeRawResults } from "./papers-enrichment.mjs";
import { recoverRunTransaction } from "./python-runner.mjs";
import { runSummary } from "../shared/panel-model.mjs";
import { RUNS_DIR } from "./runtime-context.mjs";
import { legacyMainRun, loadState, recordMainRunNavigation, recordRunLineage, updateStateTransaction } from "./state.mjs";
import { fileStatSignature, isWithin, readJsonSafe, readSafeImageDataUri, resolveRunDir } from "./storage.mjs";

function formatRunHumanSummary(runJson, acqJson, paperCount, resultCount) {
  const cmd = runJson?.command || runJson?.action || (acqJson ? "fetch_pdf" : "search");
  const q = runJson?.query ?? acqJson?.requested_identity ?? {};

  if (cmd === "search") {
    const kw = typeof q === "string" ? q : q.text || q.query || "";
    const srcs = Array.isArray(q.sources) ? q.sources.join(" + ") : "多源";
    return {
      modeLabel: "多源主题检索",
      title: kw ? `检索：「${kw}」` : "多源学术检索",
      subtitle: `数据源: ${srcs} · 去重后 ${paperCount} 篇文献`
    };
  }
  if (cmd === "lookup") {
    const idVal = typeof q === "string" ? q : q.id || "";
    return {
      modeLabel: "DOI / ID 精确核验",
      title: `精确核验：${idVal}`,
      subtitle: q.expected_title ? `期望标题核对 · ${paperCount} 篇` : `共匹配 ${paperCount} 篇标准题录`
    };
  }
  if (cmd === "related") {
    const relMap = {
      references: "参考文献 (向前溯源)",
      citations: "施引文献 (最新跟进)",
      recommendations: "相似论文推荐"
    };
    return {
      modeLabel: "引文网络追踪",
      title: `${relMap[q.relation] || "相关文献"}：${q.id || ""}`,
      subtitle: `共发现 ${paperCount} 篇关联文献`
    };
  }
  if (cmd === "author") {
    const target = q.text || q.author_id || q.from_paper || "学者查询";
    const candCount = Array.isArray(runJson?.author_candidates) ? runJson.author_candidates.length : 0;
    return {
      modeLabel: "学者消歧与代表作",
      title: `学者：${target} (${q.provider || "openalex"})`,
      subtitle:
        paperCount > 0
          ? `已拉取 ${paperCount} 篇代表作`
          : `定位到 ${candCount} 位候选学者`
    };
  }
  if (cmd === "epmc") {
    const rawKw = typeof q === "string" ? q : q.query || q.id || "检索";
    const cleanKw = String(rawKw)
      .replace(/\s+sort_(?:cited|date):y\s*$/i, "")
      .replace(/^\((.*)\)\s+AND\s+(?:HAS_SUPPL:y|OPEN_ACCESS:y|HAS_DATA:y|SRC:PPR|HAS_FT:y|\(PUB_YEAR:\[\d+\s+TO\s+\d+\]\))(?:\s+AND\s+.*)*$/i, "$1")
      .replace(/^\((.*)\)$/, "$1")
      .replace(/^DOI:"(.*)"$/i, "$1")
      .replace(/^EXT_ID:"(\d+)"\s+AND\s+SRC:MED$/i, "pmid:$1")
      .trim();
    const fetchMode = runJson?.fetch_mode || q?.fetch || "none";
    const actuallyFetched = Boolean(runJson?.fulltext_xml_fetched || runJson?.supplementary_fetched);
    return {
      modeLabel: "Europe PMC 与全文/SI",
      title: `Europe PMC：「${cleanKw || rawKw}」`,
      subtitle: `匹配 ${paperCount} 篇文献${actuallyFetched && fetchMode && fetchMode !== "none" ? ` · 已抓包 (${fetchMode})` : ""}`
    };
  }
  if (cmd === "exa") {
    const kw = typeof q === "string" ? q : q.query || "";
    return {
      modeLabel: "Exa AI 语义检索",
      title: `Exa 语义：「${kw}」`,
      subtitle: `发现 ${paperCount} 篇论文 (${resultCount} 条原始片段)`
    };
  }
  if (cmd === "serper") {
    const sType = q.type || "scholar";
    const typeMap = {
      scholar: "Google Scholar (谷歌学术)",
      patents: "Google Patents (全球专利)",
      search: "Google 学术网页定位",
      webpage: "网页全文提取"
    };
    const firstReq = Array.isArray(q.requests) && q.requests[0] ? q.requests[0] : {};
    const kw = firstReq.q || firstReq.url || "";
    const yr = q.year_from ? ` (${q.year_from}年至今)` : "";
    return {
      modeLabel: typeMap[sType] || `Serper (${sType})`,
      title: `${typeMap[sType] || "Serper"}：「${kw}」${yr}`,
      subtitle: `返回 ${resultCount} 条结果`
    };
  }
  if (cmd === "oa" || cmd === "resolve_only") {
    return {
      modeLabel: "OA 开放获取定位",
      title: `OA 全文定位：${q.input || ""}`,
      subtitle: `已核查 ${paperCount} 篇文献的开放获取链接`
    };
  }
  if (cmd === "fetch_pdf") {
    return {
      modeLabel: "PDF 下载与校验",
      title: `PDF 下载：${q.title || q.doi || "全文文件"}`,
      subtitle: `首屏校验状态: ${acqJson?.identity?.status || "已保存"}`
    };
  }
  if (cmd === "merge") {
    return {
      modeLabel: "多批次去重合并",
      title: `合并记录 (${(q.inputs || []).length} 个来源)`,
      subtitle: `去重后共 ${paperCount} 篇文献`
    };
  }
  if (cmd === "diff") {
    return {
      modeLabel: "记录增量对比",
      title: `对比：${q.before || ""} ➔ ${q.after || ""}`,
      subtitle: `共 ${paperCount} 篇当前文献`
    };
  }
  if (cmd === "rank") {
    const vList = Array.isArray(q.venues) ? q.venues.join(", ") : "";
    return {
      modeLabel: "期刊等级查询 (easyScholar)",
      title: vList ? `期刊等级：${vList.slice(0, 48)}` : "期刊等级与分区批量标注",
      subtitle: `已核验 ${resultCount || paperCount} 条期刊/论文记录`
    };
  }
  if (cmd === "ai4scholar") {
    const m = q.mode || runJson?.ai4scholar_mode || "s2-search";
    const modeNames = {
      "s2-search": "Semantic Scholar 相关性检索 (AI4Scholar)",
      "s2-bulk": "Semantic Scholar 批量布尔检索 (AI4Scholar)",
      "s2-match": "Semantic Scholar 标题精确匹配",
      "s2-detail": "Semantic Scholar 论文详情",
      "s2-batch": "Semantic Scholar 批量查询",
      "s2-citations": "Semantic Scholar 施引追踪",
      "s2-references": "Semantic Scholar 参考文献溯源",
      "s2-recommendations": "Semantic Scholar 相似论文推荐",
      "s2-snippets": "Semantic Scholar 全文片段搜索 (500词摘录)",
      "s2-authors": "Semantic Scholar 学者搜索",
      "s2-author-papers": "Semantic Scholar 学者代表作",
      "gs-search": "Google Scholar 谷歌学术 (AI4Scholar)",
      "gs-cite": "Google Scholar 标准引用获取",
      "gs-profiles": "Google Scholar 学者主页搜索",
      "gs-author": "Google Scholar 学者主页与论文",
      patents: "Google Patents 全球专利检索 (AI4Scholar)",
      "pubmed-search": "PubMed 生物医学文献检索 (AI4Scholar)",
      "pubmed-detail": "PubMed 论文详情 (PMID)",
      "pubmed-batch": "PubMed 批量查询",
      "pubmed-citations": "PubMed 施引文献追踪",
      "pubmed-related": "PubMed 相似相关文献",
      draw: "AI 科研绘图与矢量化 (Nano Draw)",
      "auto-cite": "学术段落自动配参考文献 (Auto-Cite)",
      credits: "AI4Scholar 账户积分查询"
    };
    const kw = q.query || q.id || (Array.isArray(q.ids) ? q.ids.join(", ") : "") || "";
    const credInfo = runJson?.credits?.remaining_latest !== undefined && runJson?.credits?.remaining_latest !== null
      ? ` · 剩余积分 ${runJson.credits.remaining_latest}`
      : "";
    return {
      modeLabel: modeNames[m] || `AI4Scholar (${m})`,
      title: kw ? `${modeNames[m] || m}：「${String(kw).slice(0, 42)}」` : modeNames[m] || `AI4Scholar (${m})`,
      subtitle: `${paperCount ? `共 ${paperCount} 篇文献` : `${resultCount} 条结果`}${credInfo}`
    };
  }
  if (cmd === "sciverse") {
    const m = q.mode || runJson?.sciverse_mode || "meta-search";
    const sciverseModeNames = {
      "meta-search": "SciVerse 结构化文献检索",
      "semantic-search": "SciVerse 全文语义片段检索 (Agentic RAG)",
      content: "SciVerse 论文原文 Markdown 切片与原图",
      resource: "SciVerse 论文图表资源下载",
      relations: "SciVerse 论文引文关系追踪",
      catalog: "SciVerse 元数据字段目录自省",
      "schema-search": "SciVerse Paper Schema 结构化检索",
      "schema-materials": "SciVerse Paper Schema 复现与方法材料包",
      "schema-entities": "SciVerse Paper Schema 结构对象检索",
      "schema-evidence": "SciVerse Paper Schema 结构化证据检索",
      "schema-citations": "SciVerse Paper Schema 引文图谱扩展",
      "schema-in-paper": "SciVerse Paper Schema 单篇正文检索与定位"
    };
    const kw = q.query || q.id || q.doc_id || q.schema_id || "";
    const chunkInfo = runJson?.chunk_count ? ` · ${runJson.chunk_count} 条原文片段` : "";
    const contentInfo = runJson?.sciverse_content?.chars_returned
      ? ` · 原文 ${runJson.sciverse_content.chars_returned} 字符${runJson.sciverse_content.downloaded_figures?.length ? ` · 已下原图 ${runJson.sciverse_content.downloaded_figures.length} 张` : ""}`
      : "";
    return {
      modeLabel: sciverseModeNames[m] || `SciVerse (${m})`,
      title: kw ? `${sciverseModeNames[m] || m}：「${String(kw).slice(0, 42)}」` : sciverseModeNames[m] || `SciVerse (${m})`,
      subtitle: `${paperCount ? `共 ${paperCount} 篇文献` : `${resultCount} 条记录`}${chunkInfo}${contentInfo}`
    };
  }
  return {
    modeLabel: cmd,
    title: `检索记录 (${cmd})`,
    subtitle: `${paperCount || resultCount} 条记录`
  };
}

function loadRunBundle(runIdOrPath, zoteroMatches = {}, sharedCtx = null) {
  const runDir = resolveRunDir(runIdOrPath);
  if (!existsSync(runDir)) {
    throw new Error(`Run directory not found: ${runIdOrPath}`);
  }
  recoverRunTransaction(runDir);
  const runId = basename(runDir);
  const rawRunJson = readJsonSafe(join(runDir, "run.json"), {});
  const papersRaw = readJsonSafe(join(runDir, "papers.json"), []);
  const resultsRaw = readJsonSafe(join(runDir, "results.json"), null);
  const manifestJson = readJsonSafe(join(runDir, "manifest.json"), null);
  const fulltextSummary = readJsonSafe(join(runDir, "fulltext_summary.json"), null);
  const supplManifest = readJsonSafe(join(runDir, "supplementary_manifest.json"), null);
  const acquisitionJson = readJsonSafe(join(runDir, "acquisition.json"), null);
  const summaryMd = existsSync(join(runDir, "summary.md"))
    ? readFileSync(join(runDir, "summary.md"), "utf8")
    : "";
  const reportMd = existsSync(join(runDir, "report.md"))
    ? readFileSync(join(runDir, "report.md"), "utf8")
    : "";

  const SYSTEM_JSON_NAMES = new Set([
    "run.json",
    "manifest.json",
    "papers.json",
    "results.json",
    "response.json",
    "raw_responses.json",
    "acquisition.json",
    "fulltext_summary.json",
    "supplementary_manifest.json"
  ]);

  const files = [];
  function walkFiles(dir, relPrefix = "") {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.name === ".tx-journal.json" || entry.name.endsWith(".tx-next") || entry.name.endsWith(".lock")) continue;
      if (entry.isDirectory()) {
        walkFiles(full, rel);
      } else {
        const st = statSync(full);
        const ext = extname(entry.name).toLowerCase();
        const isDeliverable =
          !SYSTEM_JSON_NAMES.has(entry.name) &&
          (ext === ".pdf" ||
            ext === ".zip" ||
            ext === ".docx" ||
            ext === ".xlsx" ||
            ext === ".pptx" ||
            ext === ".png" ||
            ext === ".jpg" ||
            ext === ".jpeg" ||
            ext === ".webp" ||
            ext === ".svg" ||
            ext === ".bib" ||
            rel.startsWith("supplementary/") ||
            rel.startsWith("figures/") ||
            entry.name === "annotated_text.md" ||
            entry.name === "fulltext_excerpt.md" ||
            entry.name === "schema_materials.md" ||
            entry.name === "report.md");
        files.push({
          path: rel,
          fullPath: full,
          size: st.size,
          ext,
          isDeliverable
        });
      }
    }
  }
  walkFiles(runDir);

  const hasFetchedFiles = existsSync(join(runDir, "fulltext.xml")) ||
    Boolean(supplManifest?.files?.some((file) => isWithin(runDir, resolve(runDir, file.path)) && existsSync(resolve(runDir, file.path))));
  const state = loadState();
  const ctx = sharedCtx || createEnrichContext(state);
  let papers = enrichPapersList(papersRaw, state, zoteroMatches, {
    fetchedPaperKey: hasFetchedFiles && papersRaw[0] ? computePaperKey(papersRaw[0]) : null
  }, ctx);
  const exportedSaveDirForRun = state.runExports?.[runId] || rawRunJson.exported_save_dir || null;
  const supplDeliverables = files.filter((f) => f.path.startsWith("supplementary/"));
  if (papers.length > 0 && supplDeliverables.length > 0) {
    const firstP = papers[0];
    const savedSupplDir = exportedSaveDirForRun ? join(exportedSaveDirForRun, "supplementary") : join(runDir, "supplementary");
    const supplPaths = supplDeliverables.map((f) =>
      exportedSaveDirForRun ? join(exportedSaveDirForRun, f.path) : f.fullPath
    );
    papers[0] = {
      ...firstP,
      epmc_saved_dir: firstP.epmc_saved_dir || savedSupplDir,
      epmc_suppl_files: firstP.epmc_suppl_files?.length ? firstP.epmc_suppl_files : supplPaths
    };
  }
  if (rawRunJson.diff && typeof rawRunJson.diff === "object") {
    const addedList = Array.isArray(rawRunJson.diff.added) ? rawRunJson.diff.added : [];
    const changedList = Array.isArray(rawRunJson.diff.changed) ? rawRunJson.diff.changed : [];
    const removedList = Array.isArray(rawRunJson.diff.removed) ? rawRunJson.diff.removed : [];
    papers = papers.map((p) => {
      const isAdded = addedList.some((cand) => computePaperKey(cand) === p.paper_key || samePaperIdentity(p, cand));
      const changedEntry = changedList.find(
        (c) => samePaperIdentity(p, { identifiers: c.identifiers || {}, title: c.after?.title, year: c.after?.year })
      );
      return {
        ...p,
        diff_status: isAdded ? "added" : changedEntry ? "changed" : "unchanged",
        diff_fields: changedEntry?.fields || []
      };
    });
    if (removedList.length > 0) {
      const enrichedRemoved = enrichPapersList(removedList, state, zoteroMatches, null, ctx).map((rp, idx) => ({
        ...rp,
        index: papers.length + idx + 1,
        diff_status: "removed",
        diff_fields: []
      }));
      papers = [...papers, ...enrichedRemoved];
    }
  }
  const sourceStatuses = rawRunJson.source_status || rawRunJson.source_statuses || {};
  const cmdName = rawRunJson.command || rawRunJson.action || (acquisitionJson ? "fetch_pdf" : "search");
  const ai4sMode = rawRunJson.ai4scholar_mode || rawRunJson.query?.mode || "";
  const sciverseMode = rawRunJson.sciverse_mode || rawRunJson.query?.mode || "";
  const isWrappedSerperPayload = Boolean(resultsRaw && typeof resultsRaw === "object" && !Array.isArray(resultsRaw) && Array.isArray(resultsRaw.results));
  const shouldIncludeRawResults =
    isWrappedSerperPayload ||
    cmdName === "serper" ||
    (cmdName === "exa" && (rawRunJson.unconverted_result_count > 0 || papers.length === 0)) ||
    (cmdName === "ai4scholar" && ai4sMode === "s2-snippets" && papers.length === 0) ||
    (cmdName === "sciverse" && ["catalog", "schema-entities", "schema-in-paper"].includes(sciverseMode) && papers.length === 0);
  const enrichedResults = shouldIncludeRawResults ? normalizeRawResults(resultsRaw, state, ctx) : [];

  const normalizedCandidates = Array.isArray(rawRunJson.author_candidates)
    ? rawRunJson.author_candidates.map((c) => {
        const cleanAuthorId = String(c.author_id || "").replace(/^https?:\/\/openalex\.org\//i, "");
        const wCount = c.works_count ?? c.paper_count ?? undefined;
        const cCount = c.cited_by_count ?? c.citation_count ?? undefined;
        return {
          ...c,
          author_id: cleanAuthorId,
          works_count: wCount,
          paper_count: wCount,
          cited_by_count: cCount,
          citation_count: cCount,
          affiliations: normalizeAffiliationsList(c.affiliations)
        };
      })
    : [];

  const humanSummary = formatRunHumanSummary(rawRunJson, acquisitionJson, papers.length, countNormalizedResults(resultsRaw));

  const exportedSaveDir = state.runExports?.[runId] || rawRunJson.exported_save_dir || null;
  let hydratedSciverseContent = rawRunJson.sciverse_content;
  if (
    hydratedSciverseContent &&
    Array.isArray(hydratedSciverseContent.downloaded_figures) &&
    hydratedSciverseContent.downloaded_figures.length
  ) {
    const inlineImages = {};
    const allowedRoots = [runDir, ...(exportedSaveDir ? [exportedSaveDir] : [])];
    for (const df of hydratedSciverseContent.downloaded_figures) {
      const imgPath = (df.saved_path && existsSync(df.saved_path))
        ? df.saved_path
        : (df.local_path ? resolve(runDir, df.local_path) : null);
      if (!imgPath) continue;
      const uri = readSafeImageDataUri(imgPath, allowedRoots);
      if (uri) {
        if (df.file_name) inlineImages[df.file_name] = uri;
        if (df.local_path) inlineImages[df.local_path] = uri;
      }
    }
    if (Object.keys(inlineImages).length > 0) {
      hydratedSciverseContent = { ...hydratedSciverseContent, inlineImages };
    }
  }

  const runJson = {
    ...rawRunJson,
    ...(hydratedSciverseContent ? { sciverse_content: hydratedSciverseContent } : {}),
    ...(state.runExports?.[runId] ? { exported_save_dir: state.runExports[runId] } : {}),
    command: cmdName,
    action: cmdName,
    timestamp: rawRunJson.created_at || rawRunJson.timestamp || acquisitionJson?.retrieved_at || null,
    source_status: sourceStatuses,
    source_statuses: sourceStatuses,
    author_candidates: normalizedCandidates,
    humanSummary
  };

  return {
    runId,
    runDir,
    run: runJson,
    papers,
    results: enrichedResults,
    summaryMd,
    reportMd,
    manifest: manifestJson,
    fulltextSummary,
    supplementaryManifest: supplManifest,
    acquisition: acquisitionJson,
    files,
    deliverableFiles: files.filter((f) => f.isDeliverable)
  };
}


const runSummaryCache = new Map();


function listRecentRuns(limit = 40) {
  if (!existsSync(RUNS_DIR)) return [];
  const dirEntries = [];
  for (const e of readdirSync(RUNS_DIR, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith(".")) continue;
    try {
      const dir = join(RUNS_DIR, e.name);
      const st = statSync(dir);
      dirEntries.push({ name: e.name, dir, mtimeMs: st.mtimeMs });
    } catch {}
  }
  dirEntries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return dirEntries.slice(0, limit).map(({ name, dir, mtimeMs }) => {
    const sig = [
      mtimeMs,
      fileStatSignature(join(dir, "run.json")),
      fileStatSignature(join(dir, "acquisition.json")),
      fileStatSignature(join(dir, "papers.json")),
      fileStatSignature(join(dir, "results.json"))
    ].join("|");
    const cached = runSummaryCache.get(dir);
    if (cached && cached.sig === sig) {
      return cached.entry;
    }
    const runJson = readJsonSafe(join(dir, "run.json"), null);
    const acqJson = readJsonSafe(join(dir, "acquisition.json"), null);
    const papers = readJsonSafe(join(dir, "papers.json"), null);
    const resultsRaw = readJsonSafe(join(dir, "results.json"), null);
    const legacy = runSummary(runJson || {});
    const paperCount = Array.isArray(papers) ? papers.length : resultsRaw ? 0 : legacy.count;
    const resultCount = countNormalizedResults(resultsRaw);
    const cmd = runJson?.command || runJson?.action || (acqJson ? "fetch_pdf" : "search");
    const human = formatRunHumanSummary(runJson, acqJson, paperCount, resultCount);
    const entry = {
      runId: name,
      runDir: dir,
      mtimeMs,
      timestamp: runJson?.created_at || legacy.createdAt || acqJson?.retrieved_at || new Date(mtimeMs).toISOString(),
      action: cmd,
      modeLabel: human.modeLabel,
      humanTitle: human.title,
      humanSubtitle: human.subtitle,
      status: runJson?.status || acqJson?.status || "unknown",
      query: runJson?.query || acqJson?.requested_identity || {},
      paperCount,
      resultCount,
      savedPath: acqJson?.saved_pdf_path || runJson?.exported_save_dir || null,
      sourceStatuses: runJson?.source_status || runJson?.source_statuses || {}
    };
    runSummaryCache.set(dir, { sig, entry });
    return entry;
  });
}


function summarizeRunForModel(bundle) {
  const lines = [];
  const r = bundle.run || {};
  const human = r.humanSummary || {};
  lines.push(
    `### 三木文献检索结果：${human.title || bundle.runId}`,
    `- **检索模式**：${human.modeLabel || r.command || "search"} | **状态**：\`${r.status || "success"}\` | **论文数**：\`${bundle.papers?.length || 0}\` | **原始结果数**：\`${bundle.results?.length || 0}\``,
    `- **批次 ID**：\`${bundle.runId}\`（归档路径：\`${bundle.runDir}\`）`
  );
  if (r.exported_save_dir) {
    lines.push(`- **已同步保存至目录**：\`${r.exported_save_dir}\``);
  }
  const srcMap = r.source_status || r.source_statuses || {};
  if (Object.keys(srcMap).length) {
    const statusParts = Object.entries(srcMap).map(
      ([k, v]) =>
        `${k}: ${v.status}${v.error ? ` (${v.error})` : ""} [fetched=${v.fetched ?? 0}${v.truncated ? ", truncated" : ""}]${v.sort_scope === "retrieved_candidates" ? "（仅对已召回候选排序，并非全库排名）" : ""}`
    );
    lines.push(`- **数据源状态**：${statusParts.join(" | ")}`);
  }
  if (bundle.papers?.length) {
    lines.push("", "#### 候选论文列表（可在右侧「三木文献检索」面板查看完整详情、下载 PDF 或加入收藏篮）：");
    for (const p of bundle.papers.slice(0, 15)) {
      const doi = p.identifiers?.doi?.[0];
      const primaryLink = p.clickable_links?.[0]?.url;
      const titleMd = primaryLink ? `[${p.title}](${primaryLink})` : p.title;
      const authorsStr = (p.authors || [])
        .slice(0, 3)
        .map((a) => a.name)
        .join(", ");
      const rankBadges = p.venue_rank?.badges?.length ? ` | 等级: ${p.venue_rank.badges.join(" · ")}` : "";
      lines.push(
        `${p.index}. **${titleMd}** (${p.year || "n.d."}) — ${authorsStr || "Unknown"}${p.journal ? ` | *${p.journal}*` : ""}${rankBadges} | 进度: ${p.handoff_stage_label || p.handoff_stage}${doi ? ` | DOI: [${doi}](https://doi.org/${doi})` : ""}`
      );
    }
  }
  if (r.draw_result) {
    const dr = r.draw_result;
    lines.push("", `#### AI4Scholar 科研绘图结果 (${dr.action})：`);
    if (dr.imageUrl) lines.push(`- **图片链接**：${dr.imageUrl}`, "", `![科研配图](${dr.imageUrl})`);
    if (dr.svgUrl) lines.push(`- **SVG 矢量链接**：${dr.svgUrl}`);
    if (dr.pdfUrl) lines.push(`- **矢量 PDF 链接**：${dr.pdfUrl}`);
    if (dr.pptxUrl) lines.push(`- **可编辑 PPTX 链接**：${dr.pptxUrl}`);
    if (dr.savedFiles && Object.keys(dr.savedFiles).length) {
      lines.push(`- **已下载本地文件**：\`${JSON.stringify(dr.savedFiles)}\``);
    }
    if (dr.optimizedPrompt) lines.push(`- **优化后 Prompt**：${dr.optimizedPrompt}`);
    if (dr.critique) lines.push("", "#### 专家审稿意见：", dr.critique);
  }
  if (r.auto_cite_result) {
    const ac = r.auto_cite_result;
    lines.push("", "#### Auto-Cite 自动引文标注结果：", "", ac.annotatedText || "");
    if (Array.isArray(ac.references) && ac.references.length) {
      lines.push("", "#### 匹配参考文献：", ...ac.references.map((ref, idx) => `[${ref.number || idx + 1}] ${ref.formatted || ref.title}`));
    }
  }
  if (r.credits_balance) {
    const cb = r.credits_balance;
    lines.push(
      "",
      `#### AI4Scholar 积分余额：可用 **${cb.total_available ?? 0}**（永久积分: ${cb.permanent ?? 0}，会员月度剩余: ${cb.member_monthly_remaining ?? 0}，当前 Key 累计消耗: ${cb.key_credits_used ?? 0}）`
    );
  }
  if (r.gs_citations) {
    const gc = r.gs_citations;
    if (Array.isArray(gc.citations) && gc.citations.length) {
      lines.push("", "#### Google Scholar 标准引用格式：");
      for (const c of gc.citations) {
        lines.push(`- **${c.title || "格式"}**：${c.snippet || ""}`);
      }
    }
    if (Array.isArray(gc.links) && gc.links.length) {
      lines.push(
        "- **导出链接**：" + gc.links.map((l) => `[${l.name || "Link"}](${l.link})`).join(" | ")
      );
    }
  }
  if (r.sciverse_content) {
    const sc = r.sciverse_content;
    lines.push(
      "",
      `#### SciVerse 论文原文 Markdown 切片 (doc_id: \`${sc.doc_id}\`, offset: \`${sc.offset}\`, 返回字符: \`${sc.chars_returned}\`, 下一偏移: \`${sc.next_offset ?? "末尾"}\`)：`
    );
    if (Array.isArray(sc.downloaded_figures) && sc.downloaded_figures.length) {
      lines.push(
        `- **已提取下载原图 (${sc.downloaded_figures.length} 张)**：` +
          sc.downloaded_figures.map((f) => `\`${f.saved_path || f.local_path}\``).join(", ")
      );
    }
    if (sc.text) {
      lines.push("", "```markdown", String(sc.text).slice(0, 2400) + (String(sc.text).length > 2400 ? "\n...(更多内容见 fulltext_excerpt.md 或右侧面板)" : ""), "```");
    }
  }
  if (r.sciverse_materials && Array.isArray(r.sciverse_materials.items) && r.sciverse_materials.items.length) {
    lines.push("", `#### SciVerse Paper Schema 结构化研究材料包 (goal: \`${r.sciverse_materials.goal}\`)：`);
    for (const mItem of r.sciverse_materials.items.slice(0, 5)) {
      const sp = mItem.schema_paper || {};
      lines.push(
        `- **${sp.title || mItem.schema_id}** (\`${mItem.schema_id}\`, ${sp.year || "n.d."})`,
        ...(sp.research_problem ? [`  - **研究问题**：${sp.research_problem}`] : []),
        ...(sp.central_contribution ? [`  - **核心贡献**：${sp.central_contribution}`] : []),
        ...(sp.headline_result ? [`  - **主要结果**：${sp.headline_result}`] : []),
        `  - **结构对象 (Entities)**：${(mItem.entities || []).length} 项 | **逻辑关系 (Relations)**：${(mItem.relations || []).length} 条 | **结构证据 (Evidence)**：${(mItem.evidence || []).length} 条`
      );
    }
  }
  if (Array.isArray(r.sciverse_evidence) && r.sciverse_evidence.length) {
    lines.push("", `#### SciVerse 结构化证据命中（共 ${r.sciverse_evidence.length} 条）：`);
    for (const ev of r.sciverse_evidence.slice(0, 10)) {
      lines.push(
        `- **[${(ev.groups || []).join(",")}] \`${ev.key || "value"}\`** (${ev.paper_title || ev.schema_id})：${String(ev.value_text || "").slice(0, 220)}`
      );
    }
  }
  if (r.sciverse_in_paper && Array.isArray(r.sciverse_in_paper.segments) && r.sciverse_in_paper.segments.length) {
    lines.push("", `#### SciVerse 单篇正文段落检索 (\`${r.sciverse_in_paper.schema_id}\`, 共 ${r.sciverse_in_paper.segments.length} 段)：`);
    for (const seg of r.sciverse_in_paper.segments.slice(0, 8)) {
      lines.push(`- **${seg.marker || seg.paragraph_id}** (${(seg.section_path || []).join(" / ")})：${String(seg.text || "").slice(0, 240)}`);
    }
  }
  if (bundle.results?.length && (!bundle.papers || bundle.papers.length === 0)) {
    lines.push("", `#### 检索结果条目（共 ${bundle.results.length} 条）：`);
    for (const item of bundle.results.slice(0, 15)) {
      const title = item.title || item.id || "Result";
      const link = item.link || item.url || "";
      const metaParts = [
        item.year ? `${item.year}` : "",
        item.publicationInfo || item.publicationNumber || "",
        item.citedBy !== undefined ? `被引:${item.citedBy}` : "",
        item.extracted_dois?.length ? `DOI:${item.extracted_dois[0]}` : ""
      ].filter(Boolean);
      lines.push(
        `${item.index}. ${link ? `**[${title}](${link})**` : `**${title}**`}${metaParts.length ? ` (${metaParts.join(" · ")})` : ""}${item.snippet ? `\n   > ${String(item.snippet).slice(0, 160)}` : ""}`
      );
    }
  }
  return lines.join("\n");
}


function findKnownPaperByAnyId(rawId, state) {
  const normTarget = normalizeGraphNodeId(rawId);
  const cleanRaw = String(rawId || "").trim().toLowerCase();
  const matchPaper = (p) => {
    if (!p) return false;
    const pk = normalizeGraphNodeId(p.paper_key || computePaperKey(p));
    if (pk && pk === normTarget) return true;
    const ids = p.identifiers || {};
    for (const d of ids.doi || []) {
      if (`doi:${String(d).toLowerCase()}` === normTarget || String(d).toLowerCase() === cleanRaw) return true;
    }
    for (const oa of ids.openalex || []) {
      const cleanOa = String(oa).replace(/^https?:\/\/openalex\.org\//i, "").toUpperCase();
      if (`openalex:${cleanOa}` === normTarget) return true;
    }
    for (const s2 of ids.semantic_scholar || []) {
      if (`s2:${String(s2).toLowerCase()}` === normTarget || String(s2).toLowerCase() === cleanRaw) return true;
    }
    for (const arx of ids.arxiv || []) {
      if (`arxiv:${String(arx).toLowerCase()}` === normTarget || String(arx).toLowerCase() === cleanRaw) return true;
    }
    return false;
  };

  for (const bp of state?.basket || []) {
    if (matchPaper(bp)) return bp;
  }
  const recent = listRecentRuns(18);
  for (const rMeta of recent) {
    const rPapers = readJsonSafe(join(RUNS_DIR, basename(rMeta.runId), "papers.json"), []);
    if (Array.isArray(rPapers)) {
      for (const rp of rPapers) {
        if (matchPaper(rp)) return rp;
      }
    }
  }
  return null;
}

function resolveBestSeedForRelated(rawId, state) {
  const clean = String(rawId || "").trim();
  const known = findKnownPaperByAnyId(clean, state);
  if (known) {
    const doi = known.identifiers?.doi?.[0];
    if (doi) return { resolvedId: String(doi), knownPaper: known };
    const oa = known.identifiers?.openalex?.[0];
    if (oa && /^s2:/i.test(clean)) {
      return {
        resolvedId: `openalex:${String(oa).replace(/^https?:\/\/openalex\.org\//i, "")}`,
        knownPaper: known
      };
    }
  }
  return { resolvedId: clean, knownPaper: known };
}


// Only a validated bundle can become the active run. OA evidence, lineage and
// navigation commit together so another process cannot observe a partial update.
function commitRunNavigation(runId, preserveActiveRun, updateState, origin = null) {
  updateStateTransaction(state => {
    if (preserveActiveRun && state.lastRunId !== undefined && !updateState && !origin) return false;
    updateState?.(state);
    if (origin) recordRunLineage(state, runId, origin);
    if (!preserveActiveRun) recordMainRunNavigation(state, runId);
    else if (state.lastRunId === undefined) state.lastRunId = legacyMainRun(listRecentRuns(35), runId);
  });
}

export { commitRunNavigation, findKnownPaperByAnyId, listRecentRuns, loadRunBundle, resolveBestSeedForRelated, summarizeRunForModel };
