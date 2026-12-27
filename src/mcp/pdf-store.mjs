import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { getEffectiveConfig } from "./config.mjs";
import { computePaperKey, normalizeDoi } from "./paper-identity.mjs";
import { resolvePythonRuntime } from "./runtime-context.mjs";
import { updateStateTransaction } from "./state.mjs";
import { fileStatSignature, makeSafeFileStem } from "./storage.mjs";

function scanSaveDirPdfIndex(saveDir = getEffectiveConfig().settings.resolvedExportDir) {
  const byExactStem = new Map();
  const entries = [];
  try {
    if (!existsSync(saveDir)) return { byExactStem, entries };
    for (const entry of readdirSync(saveDir, { withFileTypes: true })) {
      if (!entry.isFile() || extname(entry.name).toLowerCase() !== ".pdf") continue;
      const fullPath = join(saveDir, entry.name);
      const stemLower = basename(entry.name, extname(entry.name)).toLowerCase().trim();
      const normAlnum = stemLower.replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
      byExactStem.set(stemLower, fullPath);
      entries.push({ stemLower, normAlnum, fullPath });
    }
  } catch {
    // Ignore scan errors on inaccessible directories
  }
  return { byExactStem, entries, syncVerifyBudget: 3 };
}

const localPdfFirstPageTextCache = new Map();

function extractPdfFirstPageTextSync(pdfPath, pdfIndex = null) {
  if (!pdfPath || !existsSync(pdfPath)) return "";
  const resolved = resolve(pdfPath);
  const sig = `${resolved}|${fileStatSignature(resolved)}`;
  if (localPdfFirstPageTextCache.has(sig)) {
    return localPdfFirstPageTextCache.get(sig);
  }
  let buf;
  try {
    buf = readFileSync(resolved);
  } catch {
    return "";
  }
  if (!inspectPdfBufferNode(buf)) {
    localPdfFirstPageTextCache.set(sig, "");
    return "";
  }
  if (pdfIndex && typeof pdfIndex.syncVerifyBudget === "number") {
    if (pdfIndex.syncVerifyBudget <= 0) {
      return buf.subarray(0, Math.min(buf.length, 65536)).toString("latin1");
    }
    pdfIndex.syncVerifyBudget -= 1;
  }
  let text = "";
  const pyRt = resolvePythonRuntime();
  if (pyRt.supported) {
    try {
      const res = spawnSync(
        pyRt.cmd,
        [
          ...pyRt.prefixArgs,
          "-c",
          "import fitz, sys\nwith fitz.open(sys.argv[1]) as doc:\n    print(doc[0].get_text() if len(doc) else '')",
          resolved
        ],
        { encoding: "utf8", timeout: 3000, windowsHide: true }
      );
      if (res.status === 0 && typeof res.stdout === "string") {
        text = res.stdout;
      }
    } catch {}
  }
  localPdfFirstPageTextCache.set(sig, text);
  return text;
}

function verifyLocalPdfIdentitySync(pdfPath, paper, pdfIndex = null) {
  if (!pdfPath || !paper || !existsSync(pdfPath)) {
    return { status: "needs_review", matched: false };
  }
  const targetDoi = normalizeDoi(paper?.identifiers?.doi?.[0] || "");
  const clean = (s) => String(s || "").toLowerCase().replace(/[^\w\u4e00-\u9fa5]+/g, "");
  const targetTitle = clean(paper?.title || "");
  if (!targetDoi && !targetTitle) {
    return { status: "not_checked", matched: false };
  }
  const rawText = extractPdfFirstPageTextSync(pdfPath, pdfIndex);
  if (!rawText || !rawText.trim()) {
    return { status: "needs_review", matched: false };
  }
  const heading = String(rawText)
    .split(/^\s*(?:references|bibliography|参考文献)\s*[:：]?\s*$/im)[0]
    .slice(0, 5000);
  const observedDois = new Set(
    (heading.match(/10\.\d{4,9}\/[^\s<>"']+/gi) || [])
      .map((d) => normalizeDoi(d))
      .filter(Boolean)
  );
  const doiFound = Boolean(targetDoi && observedDois.has(targetDoi));
  const hasConflictingDoi = Boolean(targetDoi && observedDois.size > 0 && !doiFound);
  const titleFound = Boolean(targetTitle && clean(heading).includes(targetTitle));
  const matched = Boolean((targetDoi ? doiFound : titleFound) && (targetTitle ? titleFound : true) && !hasConflictingDoi);
  return {
    status: matched ? "matched" : "needs_review",
    matched,
    doi_found: doiFound,
    title_found: titleFound,
    has_conflicting_doi: hasConflictingDoi
  };
}

function buildEvidencePdfOwnersMap(state) {
  const ownersByPath = new Map();
  for (const [k, ev] of Object.entries(state?.evidenceMap || {})) {
    if (ev?.pdfPath && typeof ev.pdfPath === "string" && existsSync(ev.pdfPath)) {
      ownersByPath.set(resolve(ev.pdfPath), k);
    }
  }
  return ownersByPath;
}

function matchLocalSavedPdfCandidate(paper, pdfIndex, currentPaperKey = null, ownersByPath = null) {
  if (!paper || !pdfIndex || !pdfIndex.entries.length) return null;
  const isOwnedByOther = (fullPath) => {
    if (!fullPath || !ownersByPath) return false;
    const owner = ownersByPath.get(resolve(fullPath));
    return Boolean(owner && currentPaperKey && owner !== currentPaperKey);
  };
  const doi = paper.identifiers?.doi?.[0];
  if (doi) {
    const cleanDoi = normalizeDoi(doi);
    const doiAlnum = cleanDoi.replace(/[^a-z0-9]+/g, "");
    const doiTail = (cleanDoi.split("/").pop() || "").replace(/[^a-z0-9]+/g, "");
    for (const item of pdfIndex.entries) {
      if (isOwnedByOther(item.fullPath)) continue;
      if ((doiAlnum.length >= 8 && item.normAlnum.includes(doiAlnum)) ||
          (doiTail.length >= 7 && item.normAlnum.includes(doiTail))) {
        return item.fullPath;
      }
    }
  }
  const stem = makeSafeFileStem(paper.year, paper.title, "paper").toLowerCase();
  if (pdfIndex.byExactStem.has(stem)) {
    const exactHit = pdfIndex.byExactStem.get(stem);
    if (!isOwnedByOther(exactHit)) return exactHit;
  }
  if (paper.title && String(paper.title).trim().length >= 8) {
    const normFullTitle = String(paper.title)
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
    const normStemTitle = String(paper.title)
      .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 76)
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
    if (normFullTitle.length >= 8) {
      for (const item of pdfIndex.entries) {
        if (isOwnedByOther(item.fullPath)) continue;
        if (item.stemLower === stem || item.normAlnum.includes(normFullTitle) || (normStemTitle.length >= 12 && item.normAlnum.includes(normStemTitle))) {
          return item.fullPath;
        }
      }
    }
  }
  return null;
}

function resolveVerifiedLocalPdfForPaper(paper, state, pdfIndex = null, ownersByPath = null) {
  if (!paper) return { localPdf: null, candidatePdf: null };
  const key = paper.paper_key || computePaperKey(paper);
  const savedEv = state?.evidenceMap?.[key] || {};
  // 1. Priority: explicitly recorded paper_key -> pdfPath in state.evidenceMap
  if (savedEv.pdfPath && existsSync(savedEv.pdfPath)) {
    return { localPdf: savedEv.pdfPath, candidatePdf: savedEv.pdfPath };
  }
  const owners = ownersByPath || buildEvidencePdfOwnersMap(state);
  const candidate =
    (paper.local_pdf_path && existsSync(paper.local_pdf_path) && (!owners.has(resolve(paper.local_pdf_path)) || owners.get(resolve(paper.local_pdf_path)) === key)
      ? paper.local_pdf_path
      : null) ||
    matchLocalSavedPdfCandidate(paper, pdfIndex, key, owners);
  if (!candidate) {
    return { localPdf: null, candidatePdf: null };
  }
  // 2. Filename match or unrecorded path is only a candidate; require first-page identity verification before auto-associating
  const check = verifyLocalPdfIdentitySync(candidate, paper, pdfIndex);
  if (check.matched) {
    return { localPdf: candidate, candidatePdf: candidate };
  }
  return { localPdf: null, candidatePdf: candidate };
}

function inspectPdfBufferNode(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  const head = buf.subarray(0, Math.min(1024, buf.length)).toString("latin1");
  const tail = buf.subarray(Math.max(0, buf.length - 65536)).toString("latin1");
  if (!head.includes("%PDF-") || !tail.includes("%%EOF")) return null;
  return { header: true, trailer: true, bytes: buf.length };
}

// Both acquisition routes persist the destination before linking it.
// Preserve completed reading and mirror the same path to any basket entry.
function linkSavedPdf(key, acquisition) {
  if (!key) return;
  const pdfPath = acquisition.saved_pdf_path;
  const stage = acquisition.identity?.status === "matched" ? "identity_checked" : "file_obtained";
  updateStateTransaction((state) => {
    const previous = state.evidenceMap[key] || {};
    state.evidenceMap[key] = {
      ...previous, stage: previous.stage === "read" ? "read" : stage,
      pdfPath, acquisition, updatedAt: new Date().toISOString()
    };
    state.basket = state.basket.map((paper) =>
      (paper.paper_key || computePaperKey(paper)) === key ? { ...paper, local_pdf_path: pdfPath } : paper
    );
  });
}

export { buildEvidencePdfOwnersMap, inspectPdfBufferNode, linkSavedPdf, resolveVerifiedLocalPdfForPaper, scanSaveDirPdfIndex };
