import { basename } from "node:path";
import { STATE_PATH } from "./runtime-context.mjs";
import { readStoredObject, withFileLockSync, writeJsonSafe } from "./storage.mjs";
import { ERROR_CODES, SanmuError } from "../shared/errors.mjs";

const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const MAX_LINEAGE_ENTRIES = 100;
const SENSITIVE_TITLE_RE = /(?:file:\/\/|\b[a-z]:[\\/]|\\\\|\/(?:Users|home)\/|(?:api[_-]?key|token|password)\s*[=:]|(?:sk-|sci-)[\w-]{12})/i;

function sanitizeLineageOrigin(origin) {
  if (!origin || typeof origin !== "object" || Array.isArray(origin)) return null;
  const parentId = typeof origin.parentId === "string" ? origin.parentId.trim() : "";
  if (!RUN_ID_RE.test(parentId)) return null;
  const entry = { parentId };
  if (typeof origin.label === "string" && origin.label.trim()) {
    entry.label = origin.label.trim().slice(0, 32);
  }
  if (typeof origin.title === "string" && origin.title.trim()) {
    const cleanTitle = origin.title.trim().slice(0, 240);
    if (!SENSITIVE_TITLE_RE.test(cleanTitle)) entry.title = cleanTitle;
  }
  if (typeof origin.provider === "string" && origin.provider.trim()) {
    entry.provider = origin.provider.trim().slice(0, 40);
  }
  return entry;
}

function loadState() {
  const saved = readStoredObject(STATE_PATH);
  if ((saved.basket !== undefined && !Array.isArray(saved.basket)) ||
      (saved.evidenceMap !== undefined && (!saved.evidenceMap || typeof saved.evidenceMap !== "object" || Array.isArray(saved.evidenceMap))) ||
      (saved.evidence !== undefined && (!saved.evidence || typeof saved.evidence !== "object" || Array.isArray(saved.evidence)))) {
    throw new SanmuError("state.json 中的收藏篮或阅读记录格式无效；已保留原文件。", {
      kind: ERROR_CODES.CORRUPT_DATA
    });
  }
  const mergedEvidenceMap = {
    ...(saved.evidence || {}),
    ...(saved.evidenceMap || {})
  };
  const { evidence: _legacyEvidence, ...restSaved } = saved;
  const savedLineage = saved.runLineage && typeof saved.runLineage === "object" && !Array.isArray(saved.runLineage)
    ? saved.runLineage
    : {};
  return {
    runNavHistory: [],
    lastZoteroImport: null,
    basket: [],
    ...restSaved,
    evidenceMap: mergedEvidenceMap,
    zoteroImports: saved.zoteroImports || {},
    runExports: saved.runExports || {},
    runLineage: savedLineage
  };
}

function recordMainRunNavigation(state, runId) {
  if (!runId) return;
  const cleanId = basename(String(runId));
  state.lastRunId = cleanId;
  const hist = Array.isArray(state.runNavHistory) ? state.runNavHistory.filter((id) => id !== cleanId) : [];
  hist.push(cleanId);
  state.runNavHistory = hist.slice(-15);
}

function recordRunLineage(state, runId, origin) {
  if (!runId) return;
  const cleanId = basename(String(runId));
  if (!RUN_ID_RE.test(cleanId)) return;
  const cleanOrigin = sanitizeLineageOrigin(origin);
  if (!cleanOrigin || cleanOrigin.parentId === cleanId) return;
  const current = state.runLineage && typeof state.runLineage === "object" && !Array.isArray(state.runLineage)
    ? { ...state.runLineage }
    : {};
  delete current[cleanId];
  current[cleanId] = { ...cleanOrigin, recordedAt: new Date().toISOString() };
  const keys = Object.keys(current);
  if (keys.length > MAX_LINEAGE_ENTRIES) {
    for (const stale of keys.slice(0, keys.length - MAX_LINEAGE_ENTRIES)) {
      delete current[stale];
    }
  }
  state.runLineage = current;
}

// Prune deleted runs and break edges to deleted parents without relinking grandchildren.
function pruneRunLineage(state, removedIds) {
  const removed = new Set((removedIds || []).map((id) => basename(String(id || ""))));
  if (!removed.size || !state.runLineage || typeof state.runLineage !== "object") return;
  const next = {};
  for (const [childId, origin] of Object.entries(state.runLineage)) {
    if (removed.has(childId) || removed.has(origin?.parentId)) continue;
    next[childId] = origin;
  }
  state.runLineage = next;
}

function projectRunLineage(state, existingRunIds) {
  const live = existingRunIds instanceof Set ? existingRunIds : new Set(existingRunIds || []);
  const result = {};
  for (const [childId, raw] of Object.entries(state?.runLineage || {})) {
    if (!live.has(childId)) continue;
    const clean = sanitizeLineageOrigin(raw);
    if (!clean || !live.has(clean.parentId) || clean.parentId === childId) continue;
    result[childId] = clean;
  }
  return result;
}

function saveState(state) {
  if (!state || typeof state !== "object") {
    writeJsonSafe(STATE_PATH, state, { backup: true });
    return state;
  }
  const { evidence: _dropLegacy, ...clean } = state;
  clean.evidenceMap = state.evidenceMap || state.evidence || {};
  writeJsonSafe(STATE_PATH, clean, { backup: true });
  return clean;
}

function updateStateTransaction(mutator) {
  return withFileLockSync(STATE_PATH, () => {
    const state = loadState();
    const res = mutator(state);
    if (res !== false) {
      saveState(state);
    }
    return state;
  });
}

// Before explicit navigation existed, imported bundles had only a directory.
// A saved null is different: the user has no current main run.
function legacyMainRun(recentRuns, skipId) {
  return recentRuns.find(run => run.runId !== skipId && !["failed", "error", "unknown"].includes(run.status))?.runId ?? null;
}

export { legacyMainRun, loadState, projectRunLineage, pruneRunLineage, recordMainRunNavigation, recordRunLineage, sanitizeLineageOrigin, updateStateTransaction };
