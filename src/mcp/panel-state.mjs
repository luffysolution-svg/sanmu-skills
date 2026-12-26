import { runSummary } from "../shared/panel-model.mjs";
import { basename, join } from "node:path";
import { getEffectiveConfig } from "./config.mjs";
import { listRecentDoc2mdJobs } from "./doc2md-jobs.mjs";
import { buildRelationshipGraph } from "./graph.mjs";
import { generateCitations } from "./paper-identity.mjs";
import { createEnrichContext, enrichPapersList } from "./papers-enrichment.mjs";
import { commitRunNavigation, listRecentRuns, loadRunBundle, summarizeRunForModel } from "./runs.mjs";
import { RUNS_DIR } from "./runtime-context.mjs";
import { legacyMainRun, loadState, projectRunLineage } from "./state.mjs";
import { readJsonSafe } from "./storage.mjs";
import { probeLocalZotero } from "./zotero.mjs";

async function getFullPanelState(activeRunId = null) {
  const state = loadState();
  const eff = getEffectiveConfig();
  const enrichCtx = createEnrichContext(state, eff.settings.resolvedExportDir);
  const recentRuns = listRecentRuns(35).map(runSummary);
  const targetRunId = activeRunId || (state.lastRunId === undefined ? legacyMainRun(recentRuns) : state.lastRunId);

  let activeBundle = null;
  let zoteroProbe = { zoteroOnline: false, collections: [], matches: {} };
  if (targetRunId) {
    try {
      const rawPapers = readJsonSafe(join(RUNS_DIR, basename(targetRunId), "papers.json"), []);
      const combinedForProbe = [...(Array.isArray(rawPapers) ? rawPapers : []), ...(state.basket || [])];
      zoteroProbe = await probeLocalZotero(combinedForProbe);
      activeBundle = loadRunBundle(targetRunId, zoteroProbe.matches, enrichCtx);
      eff.status.zotero_local = {
        online: zoteroProbe.zoteroOnline,
        url: eff.settings.zoteroUrl
      };
    } catch {
      activeBundle = null;
    }
  } else {
    zoteroProbe = await probeLocalZotero(state.basket || []);
    eff.status.zotero_local = {
      online: zoteroProbe.zoteroOnline,
      url: eff.settings.zoteroUrl
    };
  }

  const enrichedBasket = enrichPapersList(state.basket || [], state, zoteroProbe.matches, null, enrichCtx);
  const graphData = buildRelationshipGraph(
    activeBundle,
    recentRuns,
    enrichedBasket,
    state,
    zoteroProbe.matches,
    enrichCtx
  );

  const runById = new Map(recentRuns.map((r) => [r.runId, r]));
  const navHistory = (state.runNavHistory || [])
    .map((id) => runById.get(id))
    .filter(Boolean)
    .map((r) => ({
      runId: r.runId,
      action: r.action,
      modeLabel: r.modeLabel,
      humanTitle: r.humanTitle,
      count: r.count
    }));
  if (activeBundle && !navHistory.some((h) => h.runId === activeBundle.runId)) {
    const curMeta = runById.get(activeBundle.runId);
    if (curMeta) {
      navHistory.push({
        runId: curMeta.runId,
        action: curMeta.action,
        modeLabel: curMeta.modeLabel,
        humanTitle: curMeta.humanTitle,
        count: curMeta.count
      });
    }
  }

  const slimEvidenceMap = {};
  for (const [k, ev] of Object.entries(state.evidenceMap || {})) {
    if (!ev || typeof ev !== "object") continue;
    const enr = ev.enriched;
    slimEvidenceMap[k] = {
      ...(ev.readingNote ? { readingNote: ev.readingNote } : {}),
      ...(ev.stage ? { stage: ev.stage } : {}),
      ...(ev.basis ? { basis: ev.basis } : {}),
      ...(ev.reason ? { reason: ev.reason } : {}),
      ...(Array.isArray(ev.user_tags) ? { user_tags: ev.user_tags } : {}),
      ...(ev.user_note !== undefined ? { user_note: ev.user_note } : {}),
      ...(ev.pdfPath ? { pdfPath: ev.pdfPath } : {}),
      ...(ev.epmc_saved_dir ? { epmc_saved_dir: ev.epmc_saved_dir } : {}),
      ...(Array.isArray(ev.epmc_suppl_files) ? { epmc_suppl_files: ev.epmc_suppl_files } : {}),
      ...(ev.sciverse_saved_dir ? { sciverse_saved_dir: ev.sciverse_saved_dir } : {}),
      ...(Array.isArray(ev.sciverse_figure_files) ? { sciverse_figure_files: ev.sciverse_figure_files } : {}),
      ...(ev.sciverse_excerpt_path ? { sciverse_excerpt_path: ev.sciverse_excerpt_path } : {}),
      ...(ev.sciverse_materials_path ? { sciverse_materials_path: ev.sciverse_materials_path } : {}),
      ...(ev.doc2md_out_dir ? { doc2md_out_dir: ev.doc2md_out_dir } : {}),
      ...(ev.doc2md_md_path ? { doc2md_md_path: ev.doc2md_md_path } : {}),
      ...(ev.doc2md_si_out_dir ? { doc2md_si_out_dir: ev.doc2md_si_out_dir } : {}),
      ...(ev.doc2md_job_id ? { doc2md_job_id: ev.doc2md_job_id } : {}),
      ...(ev.zoteroMatch ? { zoteroMatch: ev.zoteroMatch } : {}),
      ...(ev.zoteroUndoneKey ? { zoteroUndoneKey: ev.zoteroUndoneKey, zoteroUndoneAt: ev.zoteroUndoneAt } : {}),
      ...(enr
        ? {
            enriched: {
              ...(enr.abstract ? { abstract: enr.abstract } : {}),
              ...(enr.journal ? { journal: enr.journal, venue: enr.venue } : {}),
              ...(enr.tldr ? { tldr: enr.tldr } : {}),
              ...(enr.pdfUrl ? { pdfUrl: enr.pdfUrl } : {})
            }
          }
        : {})
    };
  }

  const liveRunIds = new Set(recentRuns.map((r) => r.runId));
  if (activeBundle?.runId) liveRunIds.add(activeBundle.runId);
  const runLineage = projectRunLineage(state, liveRunIds);

  return {
    configStatus: eff.status,
    settings: {
      ...eff.settings,
      zoteroCollections: zoteroProbe.collections || []
    },
    activeRun: activeBundle,
    recentRuns,
    runNavHistory: navHistory.slice(-8),
    runLineage,
    lastZoteroImport: state.lastZoteroImport || null,
    evidenceMap: slimEvidenceMap,
    zoteroImports: Object.keys(state.zoteroImports || {}),
    basket: enrichedBasket,
    citationsPreview: generateCitations(enrichedBasket),
    graphData,
    doc2mdJobs: listRecentDoc2mdJobs(25)
  };
}


async function completeRun(runId, { preserveActiveRun = false, updateState, papers, origin = null } = {}) {
  commitRunNavigation(runId, preserveActiveRun, updateState, origin);
  const structured = await getFullPanelState(preserveActiveRun ? null : runId);
  if (preserveActiveRun) {
    const raw = papers ?? readJsonSafe(join(RUNS_DIR, runId, "papers.json"), []);
    const { matches } = await probeLocalZotero(Array.isArray(raw) ? raw : []);
    structured.subRun = loadRunBundle(runId, matches);
  }
  return { text: summarizeRunForModel(structured.subRun || structured.activeRun), structured };
}

export { completeRun, getFullPanelState };
