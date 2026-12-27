import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { getEffectiveConfig } from "./config.mjs";
import { computePaperKey, normalizeDoi, normalizeUserTags, unpackJournalAndTldr } from "./paper-identity.mjs";
import { buildEvidencePdfOwnersMap, resolveVerifiedLocalPdfForPaper, scanSaveDirPdfIndex } from "./pdf-store.mjs";
import { OFFICIAL_ZOTERO_KEYS_PATH, ZOTERO_KEYS_PATH } from "./runtime-context.mjs";
import { loadState, updateStateTransaction } from "./state.mjs";
import { readJsonSafe, writeJsonSafe } from "./storage.mjs";

async function fetchZoteroCollectionsMap(baseUrl) {
  const colMap = new Map();
  const collections = [];
  try {
    const byKey = new Map();
    const pageLimit = 100;
    for (let start = 0; start < 500; start += pageLimit) {
      const resp = await fetch(`${baseUrl}/api/users/0/collections?limit=${pageLimit}&start=${start}`, {
        headers: { "Zotero-Allowed-Request": "1" },
        signal: AbortSignal.timeout(1800)
      });
      if (!resp.ok) break;
      const raw = await resp.json();
      if (!Array.isArray(raw) || raw.length === 0) break;
      for (const c of raw) {
        if (c?.key && c?.data?.name) {
          byKey.set(c.key, {
            key: c.key,
            name: c.data.name,
            parentCollection: c.data.parentCollection || null
          });
        }
      }
      if (raw.length < pageLimit) break;
    }
    const resolveFullName = (item) => {
      const parts = [item.name];
      const visited = new Set([item.key]);
      let parentKey = item.parentCollection;
      while (parentKey && byKey.has(parentKey) && !visited.has(parentKey)) {
        visited.add(parentKey);
        const parent = byKey.get(parentKey);
        parts.unshift(parent.name);
        parentKey = parent.parentCollection;
      }
      return parts.join(" / ");
    };
    for (const [key, item] of byKey.entries()) {
      const label = resolveFullName(item);
      colMap.set(key, label);
      collections.push({ key, name: item.name, fullName: label, parentKey: item.parentCollection });
    }
    collections.sort((a, b) => a.fullName.localeCompare(b.fullName, "zh-CN"));
  } catch {
    // Ignore collection list timeout
  }
  return { colMap, collections };
}

const ZOTERO_CACHE_TTL_MS = 20000;
const ZOTERO_OFFLINE_CACHE_TTL_MS = 8000;
const zoteroStatusCache = {
  checkedAt: 0,
  baseUrl: "",
  zoteroOnline: false,
  serverId: null,
  colMap: new Map(),
  collections: []
};
const zoteroPaperMatchCache = new Map();

function invalidateZoteroProbeCache(paperKey = null) {
  if (paperKey) {
    for (const k of zoteroPaperMatchCache.keys()) {
      if (k.endsWith(`::${paperKey}`)) zoteroPaperMatchCache.delete(k);
    }
  } else {
    zoteroPaperMatchCache.clear();
    zoteroStatusCache.checkedAt = 0;
  }
}

async function probeLocalZotero(papers, forceRefresh = false) {
  const { settings } = getEffectiveConfig();
  const baseUrl = (settings.zoteroUrl || "http://127.0.0.1:23119").replace(/\/+$/, "");
  const nowMs = Date.now();
  let zoteroOnline = false;
  let serverId = null;
  let colMap = new Map();
  let collections = [];

  if (
    !forceRefresh &&
    !zoteroStatusCache.zoteroOnline &&
    zoteroStatusCache.checkedAt > 0 &&
    zoteroStatusCache.baseUrl === baseUrl &&
    nowMs - zoteroStatusCache.checkedAt < ZOTERO_OFFLINE_CACHE_TTL_MS
  ) {
    return { zoteroOnline: false, serverId: null, collections: [], matches: {} };
  }

  try {
    const pingResp = await fetch(`${baseUrl}/api/`, {
      method: "GET",
      headers: { "Zotero-Allowed-Request": "1" },
      signal: AbortSignal.timeout(500)
    });
    serverId = pingResp.headers.get("zotero-server-id") || null;
    zoteroOnline = pingResp.ok && Boolean(serverId || pingResp.headers.get("zotero-api-version"));
  } catch {
    zoteroOnline = false;
  }

  if (!zoteroOnline) {
    zoteroPaperMatchCache.clear();
    zoteroStatusCache.checkedAt = nowMs;
    zoteroStatusCache.baseUrl = baseUrl;
    zoteroStatusCache.zoteroOnline = false;
    zoteroStatusCache.serverId = null;
    zoteroStatusCache.colMap = new Map();
    zoteroStatusCache.collections = [];
    return { zoteroOnline: false, serverId: null, collections: [], matches: {} };
  }

  if (
    !forceRefresh &&
    zoteroStatusCache.zoteroOnline &&
    zoteroStatusCache.baseUrl === baseUrl &&
    zoteroStatusCache.serverId === serverId &&
    nowMs - zoteroStatusCache.checkedAt < ZOTERO_CACHE_TTL_MS
  ) {
    colMap = zoteroStatusCache.colMap;
    collections = zoteroStatusCache.collections;
  } else {
    const colRes = await fetchZoteroCollectionsMap(baseUrl);
    colMap = colRes.colMap;
    collections = colRes.collections;
    zoteroStatusCache.checkedAt = Date.now();
    zoteroStatusCache.baseUrl = baseUrl;
    zoteroStatusCache.zoteroOnline = true;
    zoteroStatusCache.serverId = serverId;
    zoteroStatusCache.colMap = colMap;
    zoteroStatusCache.collections = collections;
  }

  if (!Array.isArray(papers) || papers.length === 0) {
    return { zoteroOnline, serverId, collections, matches: {} };
  }

  const norm = (s) => String(s || "").toLowerCase().replace(/[^\w\u4e00-\u9fa5]+/g, "");
  const matches = {};
  const seenKeys = new Set();
  const uncachedTasks = [];

  for (const paper of papers.slice(0, 50)) {
    if (!paper) continue;
    const key = paper.paper_key || computePaperKey(paper);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const cacheKey = `${baseUrl}::${key}`;
    if (!forceRefresh) {
      const cached = zoteroPaperMatchCache.get(cacheKey);
      if (cached && Date.now() - cached.checkedAt < ZOTERO_CACHE_TTL_MS) {
        if (cached.matchedObj) matches[key] = cached.matchedObj;
        continue;
      }
    }
    uncachedTasks.push({ paper, key, cacheKey });
  }

  const probeSinglePaper = async ({ paper, key, cacheKey }) => {
    const doi = paper?.identifiers?.doi?.[0];
    const cleanDoi = normalizeDoi(doi);
    const targetTitle = norm(paper.title);
    const queryCandidates = [];
    if (cleanDoi) {
      queryCandidates.push({ q: cleanDoi, qmode: "everything" });
    }
    if (paper?.title && String(paper.title).trim().length >= 6) {
      queryCandidates.push({ q: String(paper.title).trim().slice(0, 80), qmode: "titleCreatorYear" });
    }
    if (!queryCandidates.length) {
      zoteroPaperMatchCache.set(cacheKey, { checkedAt: Date.now(), matchedObj: null });
      return;
    }

    let matchedObj = null;
    for (const qc of queryCandidates) {
      try {
        const url = `${baseUrl}/api/users/0/items?q=${encodeURIComponent(qc.q)}&qmode=${qc.qmode}&limit=8`;
        const resp = await fetch(url, {
          headers: { "Zotero-Allowed-Request": "1" },
          signal: AbortSignal.timeout(1400)
        });
        if (!resp.ok) continue;
        const items = await resp.json();
        if (!Array.isArray(items) || items.length === 0) continue;
        for (const item of items) {
          const data = item?.data || {};
          if (data.itemType === "attachment" || data.itemType === "note" || data.itemType === "annotation") continue;
          const itemDoi = normalizeDoi(data.DOI);
          const itemTitle = norm(data.title);
          const doiMatched = Boolean(cleanDoi && itemDoi && itemDoi === cleanDoi);
          const noDoiConflict = !(cleanDoi && itemDoi && cleanDoi !== itemDoi);
          const year = String(paper.year || "");
          const itemYear = String(data.date || "").match(/\b\d{4}\b/)?.[0] || "";
          const typeMatches = !(["preprint", "posted-content"].includes(paper.type) && data.itemType !== "preprint");
          const titleMatched = Boolean(noDoiConflict && targetTitle && itemTitle === targetTitle && typeMatches &&
            (!year || !itemYear || year === itemYear));
          if (doiMatched || titleMatched) {
            const colNames = (data.collections || []).map((ck) => colMap.get(ck) || ck).filter(Boolean);
            const tags = (data.tags || []).map((t) => t?.tag).filter(Boolean);
            matchedObj = {
              matched: true,
              itemKey: item.key,
              title: data.title,
              itemType: data.itemType,
              date: data.date,
              publicationTitle: data.publicationTitle || "",
              collections: colNames,
              tags,
              selectUri: `zotero://select/library/items/${item.key}`
            };
            break;
          }
        }
        if (matchedObj) break;
      } catch {
        // Ignore per-item Zotero timeout
      }
    }
    zoteroPaperMatchCache.set(cacheKey, { checkedAt: Date.now(), matchedObj });
    if (matchedObj) {
      matches[key] = matchedObj;
    }
  };

  const CONCURRENCY = 10;
  for (let i = 0; i < uncachedTasks.length; i += CONCURRENCY) {
    await Promise.all(uncachedTasks.slice(i, i + CONCURRENCY).map(probeSinglePaper));
  }
  return { zoteroOnline, serverId, collections, matches };
}

async function getOrAuthorizeZoteroWriteKey(baseUrl, serverId) {
  if (!serverId) {
    const r = await fetch(`${baseUrl}/api/`, {
      headers: { "Zotero-Allowed-Request": "1" },
      signal: AbortSignal.timeout(2000)
    });
    serverId = r.headers.get("zotero-server-id");
  }
  if (!serverId) {
    throw new Error("未检测到本机 Zotero 8+ 本地服务（请确认 Zotero 已启动且开启本地通信）");
  }

  // 1. Check our plugin store and official Zotero plugin store
  for (const keyFile of [ZOTERO_KEYS_PATH, OFFICIAL_ZOTERO_KEYS_PATH]) {
    const stored = readJsonSafe(keyFile, {});
    if (stored && typeof stored[serverId] === "string" && stored[serverId].length >= 12) {
      return { key: stored[serverId], serverId };
    }
  }

  // 2. Request authorization from Zotero Desktop (pops up Allow / Always Allow in Zotero)
  const authResp = await fetch(`${baseUrl}/api/local/authorize`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Zotero-Allowed-Request": "1",
      "Zotero-Server-ID": serverId
    },
    body: JSON.stringify({ appName: "Sanmu Paper Search (三木文献检索)" }),
    signal: AbortSignal.timeout(60000)
  });

  if (authResp.status === 403) {
    throw new Error("你在 Zotero 弹窗中拒绝了写入授权。");
  }
  if (!authResp.ok) {
    throw new Error(`Zotero 本地写入授权未通过 (HTTP ${authResp.status})，请确认使用 Zotero 8+ 并在弹窗中点击「允许/始终允许」。`);
  }
  const body = await authResp.json();
  if (!body?.key) {
    throw new Error("Zotero 未返回有效写入密钥。");
  }
  if (body.remember) {
    const current = readJsonSafe(ZOTERO_KEYS_PATH, {});
    current[serverId] = body.key;
    writeJsonSafe(ZOTERO_KEYS_PATH, current);
  }
  return { key: body.key, serverId };
}

function setPaperNoteAndTags(state, paperKey, userTags, userNote, paperObj = null) {
  const key = String(paperKey || paperObj?.paper_key || (paperObj ? computePaperKey(paperObj) : "")).trim();
  if (!key) throw new Error("未指定要保存批注/标签的论文键值 (paperKey)。");
  const prev = state.evidenceMap[key] || {};
  const nextTags = userTags !== undefined ? normalizeUserTags(userTags) : prev.user_tags;
  const nextNote = userNote !== undefined ? String(userNote ?? "").trim() : prev.user_note;
  state.evidenceMap[key] = {
    ...prev,
    ...(nextTags !== undefined ? { user_tags: nextTags } : {}),
    ...(nextNote !== undefined ? { user_note: nextNote } : {}),
    updatedAt: new Date().toISOString()
  };
  if (Array.isArray(state.basket)) {
    state.basket = state.basket.map((bp) =>
      (bp.paper_key || computePaperKey(bp)) === key
        ? {
            ...bp,
            ...(nextTags !== undefined ? { user_tags: nextTags } : {}),
            ...(nextNote !== undefined ? { user_note: nextNote } : {})
          }
        : bp
    );
  }
}

async function savePaperToLocalZotero(paper, collectionKey = "") {
  const { settings } = getEffectiveConfig();
  const baseUrl = (settings.zoteroUrl || "http://127.0.0.1:23119").replace(/\/+$/, "");

  const pKey = paper.paper_key || computePaperKey(paper);
  invalidateZoteroProbeCache(pKey);
  // First check live if already in Zotero (bypass offline status cache on explicit save)
  const probe = await probeLocalZotero([paper], true);
  if (!probe.zoteroOnline) {
    throw new Error("未检测到本机 Zotero 桌面端在线，请先启动 Zotero。");
  }
  if (probe.matches[pKey]?.itemKey) {
    return {
      alreadyExists: true,
      itemKey: probe.matches[pKey].itemKey,
      selectUri: probe.matches[pKey].selectUri,
      collections: probe.matches[pKey].collections || []
    };
  }

  const { key: apiKey, serverId } = await getOrAuthorizeZoteroWriteKey(baseUrl, probe.serverId);
  const unpacked = unpackJournalAndTldr(paper);
  const doi = paper?.identifiers?.doi?.[0] || "";
  const creators = (paper?.authors || [])
    .map((a) => {
      const full = String(a?.name || "").trim();
      if (!full) return null;
      const parts = full.split(/\s+/);
      if (parts.length >= 2) {
        return {
          creatorType: "author",
          firstName: parts.slice(0, -1).join(" "),
          lastName: parts[parts.length - 1]
        };
      }
      return { creatorType: "author", name: full };
    })
    .filter(Boolean);

  const curState = loadState();
  const savedEv = curState.evidenceMap?.[pKey] || {};
  const userTags = normalizeUserTags(
    Array.isArray(paper?.user_tags) && paper.user_tags.length
      ? paper.user_tags
      : savedEv.user_tags || []
  );
  const userNote =
    typeof paper?.user_note === "string" && paper.user_note.trim()
      ? paper.user_note.trim()
      : typeof savedEv.user_note === "string" && savedEv.user_note.trim()
        ? savedEv.user_note.trim()
        : "";

  const rankSummary = paper?.venue_rank?.summary ? String(paper.venue_rank.summary).trim() : "";
  const extraTags = [{ tag: "sanmu-paper-search" }];
  if (paper?.venue_rank?.jcr) extraTags.push({ tag: `JCR:${paper.venue_rank.jcr}` });
  if (paper?.venue_rank?.cas_up) extraTags.push({ tag: paper.venue_rank.cas_up });
  if (paper?.venue_rank?.ccf) extraTags.push({ tag: `CCF-${paper.venue_rank.ccf}` });
  for (const ut of userTags) {
    if (!extraTags.some((et) => et.tag === ut)) {
      extraTags.push({ tag: ut });
    }
  }

  const itemPayload = {
    itemType: paper?.type === "preprint" || paper?.type === "posted-content" ? "preprint" : "journalArticle",
    title: paper?.title || "Untitled",
    creators,
    date: paper?.publication_date || (paper?.year ? String(paper.year) : ""),
    publicationTitle: unpacked.journal || "",
    ...(unpacked.journal_info?.volume ? { volume: String(unpacked.journal_info.volume) } : {}),
    ...(unpacked.journal_info?.pages ? { pages: String(unpacked.journal_info.pages) } : {}),
    ...(doi ? { DOI: doi } : {}),
    url: doi ? `https://doi.org/${doi}` : paper?.url || "",
    abstractNote: paper?.abstract || unpacked.tldr || "",
    ...(rankSummary ? { extra: rankSummary } : {}),
    collections: collectionKey ? [collectionKey] : [],
    tags: extraTags
  };

  const createResp = await fetch(`${baseUrl}/api/users/0/items`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Zotero-Allowed-Request": "1",
      "Zotero-API-Key": apiKey,
      "Zotero-Server-ID": serverId
    },
    body: JSON.stringify([itemPayload]),
    signal: AbortSignal.timeout(15000)
  });

  if (!createResp.ok) {
    const errTxt = await createResp.text().catch(() => "");
    throw new Error(`写入 Zotero 失败 (HTTP ${createResp.status}): ${errTxt.slice(0, 200)}`);
  }

  const createJson = await createResp.json();
  const createdKey =
    createJson?.successful?.["0"]?.key ||
    createJson?.success?.["0"] ||
    createJson?.unchanged?.["0"] ||
    null;
  if (!createdKey) {
    throw new Error("Zotero 未返回新建条目的 Key。");
  }

  // If paper already has a recorded or identity-verified local PDF on disk, attach it to the new Zotero item!
  let pdfAttached = false;
  let attachmentKey = null;
  const { localPdf: localPdfPath } = resolveVerifiedLocalPdfForPaper(
    paper,
    curState,
    scanSaveDirPdfIndex(),
    buildEvidencePdfOwnersMap(curState)
  );
  if (localPdfPath && existsSync(localPdfPath)) {
    try {
      const pdfBytes = readFileSync(localPdfPath);
      const filename = basename(localPdfPath);
      const attResp = await fetch(`${baseUrl}/api/users/0/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Zotero-Allowed-Request": "1",
          "Zotero-API-Key": apiKey,
          "Zotero-Server-ID": serverId
        },
        body: JSON.stringify([
          {
            itemType: "attachment",
            parentItem: createdKey,
            linkMode: "imported_file",
            title: "Full Text PDF",
            contentType: "application/pdf",
            filename,
            tags: [],
            relations: {}
          }
        ]),
        signal: AbortSignal.timeout(15000)
      });
      if (attResp.ok) {
        const attJson = await attResp.json();
        const attKey = attJson?.successful?.["0"]?.key || attJson?.success?.["0"];
        if (attKey) {
          attachmentKey = attKey;
          const md5 = createHash("md5").update(pdfBytes).digest("hex");
          const form = new URLSearchParams({
            md5,
            filename,
            filesize: String(pdfBytes.length),
            mtime: String(Date.now()),
            contentType: "application/pdf"
          });
          const authUpload = await fetch(`${baseUrl}/api/users/0/items/${attKey}/file`, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              "If-None-Match": "*",
              "Zotero-Allowed-Request": "1",
              "Zotero-API-Key": apiKey,
              "Zotero-Server-ID": serverId
            },
            body: form.toString(),
            signal: AbortSignal.timeout(15000)
          });
          if (authUpload.ok) {
            const grant = await authUpload.json();
            if (grant?.exists) {
              pdfAttached = true;
            } else if (grant?.url && grant?.uploadKey) {
              const upResp = await fetch(grant.url, {
                method: "POST",
                headers: { "Content-Type": "application/pdf" },
                body: pdfBytes,
                signal: AbortSignal.timeout(30000)
              });
              if (upResp.ok || upResp.status === 201 || upResp.status === 204) {
                const regResp = await fetch(`${baseUrl}/api/users/0/items/${attKey}/file`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/x-www-form-urlencoded",
                    "If-None-Match": "*",
                    "Zotero-Allowed-Request": "1",
                    "Zotero-API-Key": apiKey,
                    "Zotero-Server-ID": serverId
                  },
                  body: new URLSearchParams({ upload: grant.uploadKey }).toString(),
                  signal: AbortSignal.timeout(15000)
                });
                pdfAttached = regResp.ok || regResp.status === 204;
              }
            }
          }
        }
      }
    } catch {
      // Non-fatal if PDF attachment upload fails; item metadata is already saved
    }
  }

  // If paper has a user_note, create a Zotero child note under createdKey
  let noteCreated = false;
  let noteKey = null;
  if (userNote) {
    try {
      const escNote = (s) =>
        String(s)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      const noteHtml = userNote
        .split(/\r?\n/)
        .map((line) => `<p>${escNote(line)}</p>`)
        .join("");
      const noteResp = await fetch(`${baseUrl}/api/users/0/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Zotero-Allowed-Request": "1",
          "Zotero-API-Key": apiKey,
          "Zotero-Server-ID": serverId
        },
        body: JSON.stringify([
          {
            itemType: "note",
            parentItem: createdKey,
            note: noteHtml,
            tags: userTags.map((t) => ({ tag: t })),
            relations: {}
          }
        ]),
        signal: AbortSignal.timeout(15000)
      });
      if (noteResp.ok) {
        const noteJson = await noteResp.json();
        const nKey = noteJson?.successful?.["0"]?.key || noteJson?.success?.["0"] || null;
        if (nKey) {
          noteKey = nKey;
          noteCreated = true;
        }
      }
    } catch {
      // Non-fatal if child note creation fails; parent metadata is already saved
    }
  }

  const createdZoteroItems = [
    createdKey,
    ...(attachmentKey ? [attachmentKey] : []),
    ...(noteKey ? [noteKey] : [])
  ];

  let undoAvailable = false;
  let undoWarning = null;
  try {
    await rememberZoteroImport(baseUrl, serverId, apiKey, createdKey, pKey, attachmentKey, noteKey);
    undoAvailable = true;
  } catch (err) {
    undoWarning = err.message;
  }
  invalidateZoteroProbeCache(pKey);
  return {
    alreadyExists: false,
    createdByPlugin: true,
    itemKey: createdKey,
    attachmentKey,
    noteKey,
    noteCreated,
    createdZoteroItems,
    pdfAttached,
    undoAvailable,
    undoWarning,
    selectUri: `zotero://select/library/items/${createdKey}`
  };
}

function zoteroItemSnapshot(item) {
  const sort = (value) => Array.isArray(value) ? value.map(sort) : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().filter((key) => !["key", "version"].includes(key)).map((key) => [key, sort(value[key])])) : value;
  return JSON.stringify(sort(item?.data || {}));
}

async function rememberZoteroImport(baseUrl, serverId, apiKey, itemKey, paperKey, attachmentKey = null, noteKey = null) {
  const headers = { "Zotero-Allowed-Request": "1", "Zotero-API-Key": apiKey, "Zotero-Server-ID": serverId };
  const resp = await fetch(`${baseUrl}/api/users/0/items/${itemKey}`, { headers, signal: AbortSignal.timeout(8000) });
  if (!resp.ok) throw new Error("条目已保存，但未能回读核验；为保护文献库，暂不提供自动撤销。");
  const item = await resp.json();
  const version = item?.version ?? item?.data?.version;
  if (item?.key !== itemKey || !item.data || !Number.isInteger(version)) throw new Error("Zotero 回读身份/版本无效，无法建立自动撤销记录。");
  const createdZoteroItems = [
    itemKey,
    ...(attachmentKey ? [attachmentKey] : []),
    ...(noteKey ? [noteKey] : [])
  ];
  const record = { itemKey, paperKey, serverId, baseUrl, version, snapshot: zoteroItemSnapshot(item), attachmentKey, noteKey, createdZoteroItems, children: {} };
  for (const childKey of [attachmentKey, noteKey].filter(Boolean)) {
    const childResp = await fetch(`${baseUrl}/api/users/0/items/${childKey}`, { headers, signal: AbortSignal.timeout(8000) });
    if (!childResp.ok) throw new Error("未能回读子条目，无法建立自动撤销记录。");
    const child = await childResp.json();
    if (child?.data?.parentItem !== itemKey) throw new Error("子条目父条目不匹配。");
    record.children[childKey] = { version: child.version ?? child.data.version, snapshot: zoteroItemSnapshot(child) };
  }
  updateStateTransaction((state) => {
    state.zoteroImports = { ...(state.zoteroImports || {}), [itemKey]: record };
  });
  return record;
}

async function deletePaperFromLocalZotero(itemKey, record) {
  if (!record || record.itemKey !== itemKey || !record.snapshot || !Number.isInteger(record.version)) {
    throw new Error("只能撤销有完整核验记录的插件导入；既有或旧版未核验条目请在 Zotero 中管理。");
  }
  const { settings } = getEffectiveConfig();
  const baseUrl = settings.zoteroUrl;
  const probe = await probeLocalZotero([]);
  if (!probe.zoteroOnline) throw new Error("未检测到本机 Zotero 桌面端在线，请先确认 Zotero 正在运行。");
  if (probe.serverId !== record.serverId || baseUrl !== record.baseUrl) throw new Error("Zotero 服务实例已改变，拒绝撤销其他文献库的导入。");
  const { key: apiKey, serverId } = await getOrAuthorizeZoteroWriteKey(baseUrl, probe.serverId);
  const headers = { "Zotero-Allowed-Request": "1", "Zotero-API-Key": apiKey, "Zotero-Server-ID": serverId };
  const response = await fetch(`${baseUrl}/api/users/0/items/${itemKey}`, { headers, signal: AbortSignal.timeout(8000) });
  if (response.status === 404) return { deleted: true, itemKey };
  if (!response.ok) throw new Error(`无法核验 Zotero 条目 (HTTP ${response.status})，未执行删除。`);
  const item = await response.json();
  if (item?.key !== itemKey || (item.version ?? item.data?.version) !== record.version || zoteroItemSnapshot(item) !== record.snapshot) {
    throw new Error("Zotero 条目的身份或版本已改变，未执行删除。请在 Zotero 中核对。");
  }
  const childResp = await fetch(`${baseUrl}/api/users/0/items/${itemKey}/children?limit=100`, { headers, signal: AbortSignal.timeout(8000) });
  if (!childResp.ok) throw new Error("未能核验 Zotero 子条目，未执行删除。");
  const children = await childResp.json();
  if (!Array.isArray(children) || children.some((child) => {
    const saved = record.children?.[child.key];
    return !saved || child.data?.parentItem !== itemKey || (child.version ?? child.data?.version) !== saved.version || zoteroItemSnapshot(child) !== saved.snapshot;
  })) throw new Error("Zotero 条目已新增或修改附件/笔记，未执行删除。");
  for (const [childKey, childRec] of Object.entries(record.children || {})) {
    let childDelResp;
    try {
      childDelResp = await fetch(`${baseUrl}/api/users/0/items/${childKey}`, {
        method: "DELETE",
        headers: { ...headers, ...(Number.isInteger(childRec?.version) ? { "If-Unmodified-Since-Version": String(childRec.version) } : {}) },
        signal: AbortSignal.timeout(8000)
      });
    } catch (err) {
      throw new Error(`撤销 Zotero 子条目 (${childKey}) 失败 (${err?.message || "network error"})，已停止删除父条目并保留导入记录。`);
    }
    if (!childDelResp.ok && childDelResp.status !== 404) {
      throw new Error(`撤销 Zotero 子条目 (${childKey}) 失败 (HTTP ${childDelResp.status})，已停止删除父条目并保留导入记录。`);
    }
  }
  const delResp = await fetch(`${baseUrl}/api/users/0/items/${itemKey}`, {
    method: "DELETE", headers: { ...headers, "If-Unmodified-Since-Version": String(record.version) }, signal: AbortSignal.timeout(10000)
  });
  if (!delResp.ok && delResp.status !== 404) throw new Error(`撤销 Zotero 导入失败 (HTTP ${delResp.status})，导入记录已保留。`);
  return { deleted: true, itemKey, deletedItems: record.createdZoteroItems || [itemKey] };
}

export { deletePaperFromLocalZotero, fetchZoteroCollectionsMap, getOrAuthorizeZoteroWriteKey, invalidateZoteroProbeCache, probeLocalZotero, savePaperToLocalZotero, setPaperNoteAndTags };
