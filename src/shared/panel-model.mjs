// @ts-check
/** @typedef {{paperCount?:number, resultCount?:number, count?:number, action?:string, createdAt?:string|number, timestamp?:string|number, mtimeMs?:number}} Run */
/** @typedef {{jobId:string, title?:string, sourceName?:string, input?:{pdfPath?:string}, progress?:{currentPage?:number,extractedPages?:number,totalPages?:number}}} Job */
/** @typedef {{index?:number, year?:number, citation_count?:number, venue_rank?:{badges?:string[],cas_up?:string,jcr?:string,ccf?:string,is_top_tier?:boolean,warning?:boolean|string,summary?:string,if?:number}}} Paper */

/** @param {unknown} value */
function countValue(value) {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** @param {Run} run */
export function runSummary(run) {
  const count = countValue(run.paperCount) ?? countValue(run.resultCount) ?? countValue(run.count)
    ?? (run.action === "fetch_pdf" ? 1 : 0);
  let time = 0;
  for (const raw of [run.createdAt, run.timestamp, run.mtimeMs]) {
    const ms = typeof raw === "number" ? raw : Date.parse(raw || "");
    if (Number.isFinite(ms) && ms > 0 && ms <= 8640000000000000) { time = ms; break; }
  }
  return { ...run, count, createdAt: time ? new Date(time).toISOString() : null };
}

/** @param {NonNullable<Job["progress"]>} progress */
export function progressSummary(progress) {
  const extractedPages = countValue(progress.extractedPages) ?? countValue(progress.currentPage);
  return { ...progress, extractedPages, totalPages: countValue(progress.totalPages) };
}

/** @param {Job} job */
export function jobSummary(job) {
  const title = [job.title, job.sourceName, String(job.input?.pdfPath || "").split(/[/\\]/).pop(), job.jobId]
    .find(v => typeof v === "string" && v.trim()) || "文档";
  const progress = job.progress;
  if (!progress) return { ...job, title };
  return { ...job, title, progress: progressSummary(progress) };
}

/** @param {{recentRuns?:Run[],doc2mdJobs?:Job[],activeDoc2mdJob?:Job}} data */
export function normalizePanel(data) {
  return {
    ...data,
    ...(Array.isArray(data.recentRuns) ? { recentRuns: data.recentRuns.map(runSummary) } : {}),
    ...(Array.isArray(data.doc2mdJobs) ? { doc2mdJobs: data.doc2mdJobs.map(jobSummary) } : {}),
    ...(data.activeDoc2mdJob ? { activeDoc2mdJob: jobSummary(data.activeDoc2mdJob) } : {})
  };
}

/** @param {Paper} p */
export function computePaperRecommendScore(p) {
  if (!p) return -999;
  let score = 0;
  const idx = Math.max(1, Number(p.index) || 1);
  score += Math.max(0, 18 - (idx - 1) * 0.8);
  const vr = p.venue_rank || {};
  const badgesStr = [...(vr.badges || []), vr.cas_up || "", vr.jcr || "", vr.ccf ? `CCF ${vr.ccf}` : ""].join(" ");
  if (vr.is_top_tier) score += 35;
  if (/1区|TOP/i.test(badgesStr)) score += 20;
  else if (/Q1|CCF[\s-]*A/i.test(badgesStr)) score += 14;
  if (vr.warning) score -= 40;
  const ifVal = Number(vr.if);
  if (Number.isFinite(ifVal) && ifVal > 0) {
    score += Math.min(30, ifVal * 1.1);
  }
  const cites = Math.max(0, Number(p.citation_count) || 0);
  score += Math.log10(cites + 1) * 14;
  const yr = Number(p.year) || 0;
  if (yr >= 2000 && yr <= 2030) {
    score += Math.max(0, (yr - 2015) * 1.4);
  }
  return score;
}
