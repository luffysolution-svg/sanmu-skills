import { basename } from "node:path";
import { STATE_PATH } from "./runtime-context.mjs";
import { readStoredObject, withFileLockSync, writeJsonSafe } from "./storage.mjs";

function loadState() {
  const saved = readStoredObject(STATE_PATH);
  if ((saved.basket !== undefined && !Array.isArray(saved.basket)) ||
      (saved.evidenceMap !== undefined && (!saved.evidenceMap || typeof saved.evidenceMap !== "object" || Array.isArray(saved.evidenceMap))) ||
      (saved.evidence !== undefined && (!saved.evidence || typeof saved.evidence !== "object" || Array.isArray(saved.evidence)))) {
    throw new Error("state.json 中的收藏篮或阅读记录格式无效；已保留原文件。");
  }
  const mergedEvidenceMap = {
    ...(saved.evidence || {}),
    ...(saved.evidenceMap || {})
  };
  return {
    runNavHistory: [],
    lastZoteroImport: null,
    basket: [],
    ...saved,
    evidenceMap: mergedEvidenceMap,
    evidence: mergedEvidenceMap,
    zoteroImports: saved.zoteroImports || {},
    runExports: saved.runExports || {}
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

function saveState(state) {
  if (state && typeof state === "object") {
    state.evidence = state.evidenceMap || state.evidence || {};
  }
  writeJsonSafe(STATE_PATH, state);
  return state;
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

export { legacyMainRun, loadState, recordMainRunNavigation, updateStateTransaction };
