import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { ensureSaveDir, getEffectiveConfig, redactSecrets, savePanelConfig, validateZoteroUrl } from "./config.mjs";
import { computePaperKey, generateCitations, normalizeUserTags, unpackJournalAndTldr } from "./paper-identity.mjs";
import { DOC2MD_JOBS_DIR, RUNS_DIR } from "./runtime-context.mjs";
import { loadState, pruneRunLineage, updateStateTransaction } from "./state.mjs";
import { assertReadablePath, makeSafeFileStem, readJsonSafe, resolveWorkspacePath, uniqueDestination } from "./storage.mjs";
import { probeLocalZotero } from "./zotero.mjs";
import { CHANNEL_BY_FIELD, CHANNELS } from "../shared/contracts.mjs";

function csvCell(val) {
  const s = String(val ?? "").replace(/\r?\n/g, " ").trim();
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function enrichPapersForExport(papers, state) {
  const evMap = state?.evidenceMap || {};
  return (papers || []).map((p) => {
    const key = p.paper_key || computePaperKey(p);
    const ev = evMap[key] || {};
    const tags = normalizeUserTags(
      Array.isArray(p.user_tags) && p.user_tags.length ? p.user_tags : ev.user_tags || []
    );
    const note = String(p.user_note || ev.user_note || "").trim();
    const pdfPath = p.local_pdf_path || ev.pdfPath || "";
    return { ...p, paper_key: key, user_tags: tags, user_note: note, local_pdf_path: pdfPath };
  });
}

function filterBasketPapersByTag(basket, state, tag) {
  const enriched = enrichPapersForExport(basket, state);
  const cleanTag = String(tag || "").trim().toLowerCase();
  if (!cleanTag) return enriched;
  return enriched.filter((p) =>
    (p.user_tags || []).some((t) => String(t).trim().toLowerCase() === cleanTag)
  );
}

function buildPapersCsv(papers) {
  const headers = [
    "Title",
    "Authors",
    "Year",
    "Venue",
    "DOI",
    "Citations",
    "VenueRank",
    "Tags",
    "Note",
    "LocalPDF",
    "URL"
  ];
  const rows = [headers.join(",")];
  for (const p of papers) {
    const authors = (p.authors || []).map((a) => (typeof a === "string" ? a : a?.name)).filter(Boolean).join("; ");
    const doi = p.identifiers?.doi?.[0] || "";
    const venue = unpackJournalAndTldr(p).journal || "";
    const rank = p.venue_rank?.summary || (Array.isArray(p.venue_rank?.badges) ? p.venue_rank.badges.join(" | ") : "");
    const url = p.clickable_links?.[0]?.url || (doi ? `https://doi.org/${doi}` : p.url || "");
    rows.push(
      [
        p.title || "",
        authors,
        p.year || "",
        venue,
        doi,
        p.citation_count ?? "",
        rank,
        (p.user_tags || []).join("; "),
        p.user_note || "",
        p.local_pdf_path || "",
        url
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return "\uFEFF" + rows.join("\r\n") + "\r\n";
}

function buildPapersMarkdown(papers, scopeLabel = "") {
  const citations = generateCitations(papers);
  const escMd = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
  const lines = [
    `# 文献导出清单${scopeLabel ? `（${scopeLabel}）` : ""}`,
    "",
    `- 导出时间：${new Date().toISOString().slice(0, 19).replace("T", " ")}`,
    `- 文献数量：${papers.length} 篇`,
    "",
    "## 文献总览表",
    "",
    "| # | 标题 | 年份 | 期刊 / 会议 | 被引 | 分区 / 指标 | 标签 | DOI / 链接 |",
    "| - | ---- | ---- | ----------- | ---- | ----------- | ---- | ---------- |"
  ];
  papers.forEach((p, idx) => {
    const doi = p.identifiers?.doi?.[0] || "";
    const venue = unpackJournalAndTldr(p).journal || "-";
    const rank = p.venue_rank?.summary || (Array.isArray(p.venue_rank?.badges) ? p.venue_rank.badges.join(" · ") : "-");
    const url = doi ? `https://doi.org/${doi}` : p.clickable_links?.[0]?.url || p.url || "";
    const linkMd = doi ? `[${doi}](https://doi.org/${doi})` : url ? `[来源](${url})` : "-";
    const tags = (p.user_tags || []).join(", ") || "-";
    lines.push(
      `| ${idx + 1} | ${escMd(p.title || "Untitled")} | ${p.year || "-"} | ${escMd(venue)} | ${p.citation_count ?? "-"} | ${escMd(rank)} | ${escMd(tags)} | ${linkMd} |`
    );
  });
  const noted = papers.filter((p) => p.user_note || (p.user_tags && p.user_tags.length) || p.local_pdf_path);
  if (noted.length) {
    lines.push("", "## 批注与本地文件", "");
    noted.forEach((p, idx) => {
      lines.push(`### ${idx + 1}. ${p.title || "Untitled"} (${p.year || "n.d."})`);
      if (p.user_tags?.length) lines.push(`- **标签**：${p.user_tags.join(" / ")}`);
      if (p.user_note) lines.push(`- **批注**：${p.user_note}`);
      if (p.local_pdf_path) lines.push(`- **本地 PDF**：\`${p.local_pdf_path}\``);
      lines.push("");
    });
  }
  lines.push("", "## 参考文献（GB/T 7714）", "", citations.gbt7714 || "", "");
  return lines.join("\n");
}

function exportPapersOrSvgToFile(input = {}) {
  const format = String(input.format || "bibtex").trim().toLowerCase();
  const destDir = ensureSaveDir(input.saveDir);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const rawStem = String(input.filenameStem || "").trim();

  if (format === "svg") {
    const svg = String(input.svgContent || "").trim();
    if (!svg || !/^(?:<\?xml[\s\S]{0,200})?<svg\b/i.test(svg)) {
      throw new Error("未提供有效的 SVG 图谱内容。");
    }
    if (Buffer.byteLength(svg, "utf8") > 10 * 1024 * 1024) {
      throw new Error("SVG 文件超过 10 MiB 上限。");
    }
    if (/<script\b/i.test(svg)) {
      throw new Error("SVG 内容包含不允许的脚本标签。");
    }
    const stem = makeSafeFileStem("", rawStem || `sanmu-graph-${dateStamp}`, "sanmu-graph");
    const exportedPath = uniqueDestination(destDir, `${stem}.svg`, dateStamp);
    writeFileSync(exportedPath, svg, "utf8");
    return { exportedPath, saveDir: destDir, format: "svg", count: 1 };
  }

  const state = loadState();
  const hasExplicitPapers = Array.isArray(input.papers) && input.papers.length > 0;
  const papers = hasExplicitPapers
    ? enrichPapersForExport(input.papers, state)
    : filterBasketPapersByTag(state.basket || [], state, input.tag);
  if (!papers.length) {
    throw new Error(
      input.tag ? `标签「${input.tag}」下暂无可导出的文献。` : "当前没有可导出的文献，请先勾选论文或加入收藏篮。"
    );
  }

  const citations = generateCitations(papers);
  const tagPart = input.tag ? `-${String(input.tag).trim()}` : "";
  const stem = makeSafeFileStem("", rawStem || `sanmu-papers${tagPart}-${dateStamp}`, "sanmu-papers");
  const extByFormat = { bibtex: "bib", ris: "ris", csv: "csv", markdown: "md" };
  const ext = extByFormat[format];
  if (!ext) {
    throw new Error(`不支持的导出格式: ${format}（支持 bibtex / ris / csv / markdown / svg）`);
  }

  let content = "";
  if (format === "bibtex") content = `${citations.bibtex}\n`;
  else if (format === "ris") content = `${citations.ris}\n`;
  else if (format === "csv") content = buildPapersCsv(papers);
  else content = buildPapersMarkdown(papers, input.tag ? `标签: ${input.tag}` : "");

  const exportedPath = uniqueDestination(destDir, `${stem}.${ext}`, dateStamp);
  writeFileSync(exportedPath, content, "utf8");
  return { exportedPath, saveDir: destDir, format, count: papers.length };
}

function exportSanitizedBackup(input = {}) {
  const state = loadState();
  const { settings } = getEffectiveConfig();
  const destDir = ensureSaveDir(input.saveDir);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const cleanEvidence = {};
  for (const [k, ev] of Object.entries(state.evidenceMap || {})) {
    if (!ev || typeof ev !== "object") continue;
    cleanEvidence[k] = { ...ev };
  }
  const payload = redactSecrets({
    schema_version: "1.0",
    app: "sanmu-skills",
    exportedAt: new Date().toISOString(),
    notice: "此备份不含任何 API 密钥、邮箱或 Zotero 写入密钥。",
    basket: Array.isArray(state.basket) ? state.basket : [],
    evidenceMap: cleanEvidence,
    runLineage: state.runLineage || {},
    settings: {
      exportSubdir: settings.exportSubdir,
      doc2mdSubdir: settings.doc2mdSubdir,
      zoteroUrl: settings.zoteroUrl,
      defaultSources: settings.defaultSources,
      defaultLimit: settings.defaultLimit,
      ...(settings.uiPalette ? { uiPalette: settings.uiPalette } : {}),
      uiLanguage: settings.uiLanguage || "zh"
    }
  });
  const exportedPath = uniqueDestination(destDir, `sanmu-backup-${dateStamp}.json`, dateStamp);
  writeFileSync(exportedPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return {
    exportedPath,
    saveDir: destDir,
    basketCount: payload.basket.length,
    evidenceCount: Object.keys(payload.evidenceMap).length
  };
}

function importSanitizedBackup(input = {}) {
  const rawPath = String(input.backupPath || "").trim();
  if (!rawPath) throw new Error("请提供要恢复的备份 JSON 文件路径。");
  const fullPath = resolveWorkspacePath(rawPath);
  assertReadablePath(fullPath);
  if (!existsSync(fullPath)) throw new Error(`未找到备份文件: ${fullPath}`);
  const st = statSync(fullPath);
  if (!st.isFile() || st.size > 20 * 1024 * 1024) {
    throw new Error("备份文件无效或超过 20 MiB 上限。");
  }
  const parsed = readJsonSafe(fullPath, null);
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (!Array.isArray(parsed.basket) && (!parsed.evidenceMap || typeof parsed.evidenceMap !== "object"))
  ) {
    throw new Error("备份文件格式无效：未发现 basket 或 evidenceMap 字段。");
  }

  let basketAdded = 0;
  let evidenceMerged = 0;
  updateStateTransaction((state) => {
    const existingKeys = new Set((state.basket || []).map((p) => p.paper_key || computePaperKey(p)));
    const basketIndex = new Map((state.basket || []).map((p, i) => [p.paper_key || computePaperKey(p), i]));
    for (const p of Array.isArray(parsed.basket) ? parsed.basket : []) {
      if (!p || typeof p !== "object") continue;
      const key = p.paper_key || computePaperKey(p);
      if (!existingKeys.has(key)) {
        state.basket.push({ ...p, paper_key: key });
        existingKeys.add(key);
        basketIndex.set(key, state.basket.length - 1);
        basketAdded++;
      } else {
        const idx = basketIndex.get(key);
        const cur = state.basket[idx];
        const mergedTags = normalizeUserTags([...(cur.user_tags || []), ...(p.user_tags || [])]);
        state.basket[idx] = {
          ...cur,
          ...(mergedTags.length ? { user_tags: mergedTags } : {}),
          ...(!cur.user_note && p.user_note ? { user_note: String(p.user_note).trim() } : {})
        };
      }
    }
    const evSource = parsed.evidenceMap && typeof parsed.evidenceMap === "object" ? parsed.evidenceMap : {};
    for (const [key, ev] of Object.entries(evSource)) {
      if (!ev || typeof ev !== "object") continue;
      const prev = state.evidenceMap[key] || {};
      const mergedTags = normalizeUserTags([...(prev.user_tags || []), ...(ev.user_tags || [])]);
      state.evidenceMap[key] = {
        ...ev,
        ...prev,
        ...(mergedTags.length ? { user_tags: mergedTags } : {}),
        ...(!prev.user_note && ev.user_note ? { user_note: String(ev.user_note).trim() } : {}),
        ...(!prev.readingNote && ev.readingNote ? { readingNote: String(ev.readingNote).trim() } : {}),
        ...(!prev.pdfPath && ev.pdfPath && existsSync(ev.pdfPath) ? { pdfPath: ev.pdfPath } : {}),
        updatedAt: prev.updatedAt || ev.updatedAt || new Date().toISOString()
      };
      evidenceMerged++;
    }
    if (parsed.runLineage && typeof parsed.runLineage === "object") {
      state.runLineage = { ...parsed.runLineage, ...(state.runLineage || {}) };
    }
  });

  const restoredSettingsKeys = [];
  if (input.restoreSettings !== false && parsed.settings && typeof parsed.settings === "object") {
    const s = parsed.settings;
    const safePatch = {};
    if (typeof s.exportSubdir === "string" && s.exportSubdir.trim()) {
      safePatch.exportSubdir = s.exportSubdir.trim();
      restoredSettingsKeys.push("exportSubdir");
    }
    if (typeof s.doc2mdSubdir === "string" && s.doc2mdSubdir.trim()) {
      safePatch.doc2mdSubdir = s.doc2mdSubdir.trim();
      restoredSettingsKeys.push("doc2mdSubdir");
    }
    if (typeof s.zoteroUrl === "string" && s.zoteroUrl.trim()) {
      try {
        safePatch.zoteroUrl = validateZoteroUrl(s.zoteroUrl.trim());
        restoredSettingsKeys.push("zoteroUrl");
      } catch {}
    }
    if (Array.isArray(s.defaultSources) && s.defaultSources.length) {
      safePatch.defaultSources = s.defaultSources.map((x) => String(x)).filter(Boolean);
      restoredSettingsKeys.push("defaultSources");
    }
    if (Number.isInteger(s.defaultLimit) && s.defaultLimit >= 1 && s.defaultLimit <= 20) {
      safePatch.defaultLimit = s.defaultLimit;
      restoredSettingsKeys.push("defaultLimit");
    }
    if (["warm-paper", "graphite", "slate", "pine"].includes(s.uiPalette)) {
      safePatch.uiPalette = s.uiPalette;
      restoredSettingsKeys.push("uiPalette");
    }
    if (["zh", "en"].includes(s.uiLanguage)) {
      safePatch.uiLanguage = s.uiLanguage;
      restoredSettingsKeys.push("uiLanguage");
    }
    if (Object.keys(safePatch).length) {
      savePanelConfig(safePatch);
    }
  }

  return { backupPath: fullPath, basketAdded, evidenceMerged, restoredSettingsKeys };
}

function measureDirBytes(dirPath) {
  let total = 0;
  try {
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      const full = join(dirPath, entry.name);
      if (entry.isDirectory()) total += measureDirBytes(full);
      else if (entry.isFile()) {
        try { total += statSync(full).size; } catch {}
      }
    }
  } catch {}
  return total;
}

function listDirChildrenStats(rootDir) {
  const entries = [];
  let bytes = 0;
  if (!existsSync(rootDir)) return { entries, bytes };
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const full = join(rootDir, entry.name);
    let mtimeMs = 0;
    try { mtimeMs = statSync(full).mtimeMs; } catch {}
    const dirBytes = measureDirBytes(full);
    bytes += dirBytes;
    entries.push({ name: entry.name, fullPath: full, mtimeMs, bytes: dirBytes });
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { entries, bytes };
}

function inspectRunsStorage() {
  const runs = listDirChildrenStats(RUNS_DIR);
  const jobs = listDirChildrenStats(DOC2MD_JOBS_DIR);
  const newestRunAt = runs.entries.length ? new Date(runs.entries[0].mtimeMs).toISOString() : null;
  const oldestRunAt = runs.entries.length ? new Date(runs.entries[runs.entries.length - 1].mtimeMs).toISOString() : null;
  return {
    runsCount: runs.entries.length,
    runsBytes: runs.bytes,
    doc2mdJobsCount: jobs.entries.length,
    doc2mdJobsBytes: jobs.bytes,
    totalBytes: runs.bytes + jobs.bytes,
    oldestRunAt,
    newestRunAt,
    runsDir: RUNS_DIR,
    doc2mdJobsDir: DOC2MD_JOBS_DIR
  };
}

function pruneOldRuns(keepCount = 35) {
  const keep = Math.max(0, Math.min(500, Number.isFinite(Number(keepCount)) ? Math.floor(Number(keepCount)) : 35));
  const state = loadState();
  const runs = listDirChildrenStats(RUNS_DIR);
  const toDelete = [];
  let kept = 0;
  let freedBytes = 0;
  for (const entry of runs.entries) {
    const isCurrent = keep > 0 && state.lastRunId === entry.name;
    if (kept < keep || isCurrent) {
      kept++;
      continue;
    }
    toDelete.push(entry);
  }
  const deletedIds = [];
  for (const entry of toDelete) {
    try {
      rmSync(entry.fullPath, { recursive: true, force: true });
      deletedIds.push(entry.name);
      freedBytes += entry.bytes;
    } catch {}
  }
  if (deletedIds.length) {
    updateStateTransaction((st) => {
      st.runNavHistory = (st.runNavHistory || []).filter((id) => !deletedIds.includes(id));
      pruneRunLineage(st, deletedIds);
      if (st.runExports && typeof st.runExports === "object") {
        for (const id of deletedIds) delete st.runExports[id];
      }
      if (st.lastRunId && deletedIds.includes(st.lastRunId)) {
        st.lastRunId = st.runNavHistory.at(-1) ?? null;
      }
    });
  }
  return {
    deletedCount: deletedIds.length,
    freedBytes,
    remainingRuns: runs.entries.length - deletedIds.length,
    storage: inspectRunsStorage()
  };
}

async function testSingleChannelConnectivity(rawChannel) {
  const clean = String(rawChannel || "").trim();
  const matched =
    CHANNEL_BY_FIELD.get(clean) ||
    CHANNELS.find((c) => c.key === clean || c.fields.includes(clean)) ||
    null;
  const channelKey = clean.toLowerCase() === "zotero" ? "zotero" : matched?.key || clean;
  const startedAt = Date.now();
  const { childEnv, status } = getEffectiveConfig();

  const finish = (ok, detail, extra = {}) =>
    redactSecrets({
      channel: channelKey,
      ok: Boolean(ok),
      latencyMs: Date.now() - startedAt,
      detail: String(detail || ""),
      ...extra
    });

  if (channelKey === "zotero") {
    const probe = await probeLocalZotero([], true);
    return finish(
      probe.zoteroOnline,
      probe.zoteroOnline
        ? `Zotero 桌面端在线（已读取 ${probe.collections.length} 个分类）`
        : "未检测到本机 Zotero 桌面端，请确认 Zotero 已启动且已开启本地 API。"
    );
  }

  const chStatus = status[channelKey];
  const timeout = () => AbortSignal.timeout(7000);
  try {
    if (channelKey === "polite_email") {
      const mail =
        childEnv.POLITE_EMAIL ||
        childEnv.CROSSREF_EMAIL ||
        childEnv.OPENALEX_EMAIL ||
        childEnv.UNPAYWALL_EMAIL ||
        "";
      if (!mail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) {
        return finish(false, "未配置有效的联系邮箱（格式如 user@example.com）。");
      }
      const r = await fetch(`https://api.crossref.org/works?rows=1&mailto=${encodeURIComponent(mail)}`, {
        headers: { "User-Agent": `sanmu-paper-search/1.0 (mailto:${mail})` },
        signal: timeout()
      });
      return finish(r.ok, r.ok ? "Crossref / Polite Pool 连通正常" : `Crossref 返回 HTTP ${r.status}`, { statusCode: r.status });
    }
    if (channelKey === "openalex_api_key") {
      const apiKey = childEnv.OPENALEX_API_KEY || "";
      const params = new URLSearchParams({ "per-page": "1" });
      if (apiKey) params.set("api_key", apiKey);
      const r = await fetch(`https://api.openalex.org/works?${params.toString()}`, { signal: timeout() });
      return finish(
        r.ok,
        r.ok ? (apiKey ? "OpenAlex API Key 认证正常" : "OpenAlex 公共通道连通正常") : `OpenAlex 返回 HTTP ${r.status}`,
        { statusCode: r.status }
      );
    }
    if (channelKey === "semantic_scholar_api_key") {
      const useProxy = childEnv.AI4SCHOLAR_S2_PROXY === "1" && Boolean(childEnv.AI4SCHOLAR_API_KEY);
      const url = useProxy
        ? "https://ai4scholar.net/graph/v1/paper/search?query=attention&limit=1&fields=title"
        : "https://api.semanticscholar.org/graph/v1/paper/search?query=attention&limit=1&fields=title";
      const headers = useProxy
        ? { Authorization: `Bearer ${childEnv.AI4SCHOLAR_API_KEY}` }
        : childEnv.S2_API_KEY
          ? { "x-api-key": childEnv.S2_API_KEY }
          : {};
      const r = await fetch(url, { headers, signal: timeout() });
      return finish(
        r.ok,
        r.ok
          ? useProxy
            ? "Semantic Scholar（AI4Scholar 代理）连通正常"
            : childEnv.S2_API_KEY
              ? "Semantic Scholar API Key 认证正常"
              : "Semantic Scholar 公共池连通正常"
          : `Semantic Scholar 返回 HTTP ${r.status}`,
        { statusCode: r.status }
      );
    }
    if (channelKey === "ai4scholar_api_key") {
      const key = childEnv.AI4SCHOLAR_API_KEY || "";
      if (!key) return finish(false, "未配置 AI4Scholar API Key。");
      const r = await fetch("https://ai4scholar.net/graph/v1/paper/search?query=attention&limit=1&fields=title", {
        headers: { Authorization: `Bearer ${key}` },
        signal: timeout()
      });
      const remaining = r.headers.get("x-credits-remaining");
      return finish(
        r.ok,
        r.ok
          ? `AI4Scholar 认证正常${remaining ? `（剩余积分: ${remaining}）` : ""}`
          : `AI4Scholar 返回 HTTP ${r.status}（请检查密钥或余额）`,
        { statusCode: r.status, ...(remaining ? { creditsRemaining: remaining } : {}) }
      );
    }
    if (channelKey === "sciverse_api_key") {
      const key = childEnv.SCIVERSE_API_KEY || childEnv.SCIVERSE_API_TOKEN || "";
      if (!key) return finish(false, "未配置 SciVerse API Key。");
      const base = (childEnv.SCIVERSE_BASE_URL || "https://api.sciverse.space").replace(/\/+$/, "");
      const r = await fetch(`${base}/meta-catalog`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: timeout()
      });
      return finish(
        r.ok,
        r.ok ? "SciVerse 认证通过，服务可达" : `SciVerse 返回 HTTP ${r.status}（请检查 API Key）`,
        { statusCode: r.status }
      );
    }
    if (channelKey === "easyscholar_secret_key") {
      const key = childEnv.EASYSCHOLAR_SECRET_KEY || "";
      if (!key) return finish(false, "未配置 easyScholar Secret Key。");
      const url = `https://www.easyscholar.cc/open/getPublicationRank?secretKey=${encodeURIComponent(key)}&publicationName=Nature`;
      const r = await fetch(url, { signal: timeout() });
      const data = await r.json().catch(() => null);
      const ok = r.ok && Number(data?.code) === 200;
      return finish(
        ok,
        ok ? "easyScholar 认证正常（已成功获取 Nature 分区）" : `easyScholar 校验失败（HTTP ${r.status}${data?.msg ? `：${data.msg}` : ""}）`,
        { statusCode: r.status }
      );
    }
    if (channelKey === "exa_api_key") {
      const key = childEnv.EXA_API_KEY || "";
      if (!key) return finish(false, "未配置 Exa API Key。");
      const r = await fetch("https://api.exa.ai/search", {
        method: "POST",
        headers: { "x-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({ query: "machine learning", numResults: 1, category: "publication" }),
        signal: timeout()
      });
      return finish(
        r.ok,
        r.ok ? "Exa AI 认证正常" : `Exa AI 返回 HTTP ${r.status}（请检查 API Key 或额度）`,
        { statusCode: r.status }
      );
    }
    if (channelKey === "serper_api_key") {
      const key = childEnv.SERPER_API_KEY || "";
      if (!key) return finish(false, "未配置 Serper API Key。");
      const r = await fetch("https://google.serper.dev/scholar", {
        method: "POST",
        headers: { "X-API-KEY": key, "Content-Type": "application/json" },
        body: JSON.stringify({ q: "machine learning", num: 1 }),
        signal: timeout()
      });
      return finish(
        r.ok,
        r.ok ? "Serper API 认证正常" : `Serper 返回 HTTP ${r.status}（请检查 API Key 或额度）`,
        { statusCode: r.status }
      );
    }
    if (channelKey === "mineru_api_token") {
      const token = childEnv.MINERU_API_TOKEN || "";
      if (!token) return finish(false, "未配置 MinerU API Token。");
      const r = await fetch("https://mineru.net/api/v4/extract-results/batch/00000000-0000-0000-0000-000000000000", {
        headers: { Authorization: `Bearer ${token}` },
        signal: timeout()
      });
      const body = await r.json().catch(() => null);
      const msg = String(body?.msg || body?.message || "");
      const code = Number(body?.code);
      const isTaskMissing = /task\s+not\s+found|batch\s+not\s+found/i.test(msg);
      const authFailed =
        r.status === 401 ||
        r.status === 403 ||
        code === -60005 ||
        code === -60006 ||
        code === 401 ||
        code === 403 ||
        (!isTaskMissing && /unauthori|token.*(?:invalid|expire|error)|invalid.*(?:token|key)|鉴权|认证失败/i.test(msg));
      return finish(
        !authFailed && r.status < 500,
        !authFailed && r.status < 500
          ? "MinerU Token 认证通过，服务可达"
          : `MinerU Token 认证失败（HTTP ${r.status}${msg ? `：${msg}` : ""}）`,
        { statusCode: r.status }
      );
    }
    if (chStatus) {
      return finish(Boolean(chStatus.configured), chStatus.configured ? "已配置" : "未配置");
    }
    return finish(false, `不支持测试的通道: ${rawChannel}`);
  } catch (err) {
    return finish(false, `连接异常：${err?.name === "TimeoutError" ? "请求超时 (7s)" : err?.message || String(err)}`);
  }
}

export {
  exportPapersOrSvgToFile,
  exportSanitizedBackup,
  importSanitizedBackup,
  inspectRunsStorage,
  pruneOldRuns,
  testSingleChannelConnectivity
};
