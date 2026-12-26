// @ts-check
import { computePaperRecommendScore } from "../../shared/panel-model.mjs";

/**
 * @typedef {import("../../shared/panel-model.mjs").Paper & {
 *   title?:string, paper_key?:string, abstract?:string, journal?:string|{name?:string},
 *   venue?:string, tldr?:string|{text?:string}, authors?:{name?:string}[],
 *   identifiers?:{arxiv?:string[],doi?:string[]}, handoff_stage?:string,
 *   user_tags?:string[], user_note?:string, comment_corrections?:unknown[],
 *   primary_pdf_url?:string, candidate_pdf_urls?:string[], pdfUrl?:string, local_pdf_path?:string,
 *   oa_locations?:{url?:string}[], clickable_links?:{url?:string,kind?:string,isDirectPdf?:boolean}[],
 *   zotero_match?:{matched?:boolean}, doc2md_out_dir?:string, epmc_saved_dir?:string,
 *   sciverse_saved_dir?:string, epmc_suppl_files?:string[], sciverse_figure_files?:string[]
 * }} Paper
 */

/** @param {Paper} paper */
export function safeJournalStr(paper) {
  if (!paper) return "";
  if (typeof paper.journal === "string" && paper.journal.trim()) return paper.journal.trim();
  if (paper.journal && typeof paper.journal === "object" && paper.journal.name) return String(paper.journal.name).trim();
  if (typeof paper.venue === "string" && paper.venue.trim()) return paper.venue.trim();
  return "";
}

/** @param {Paper} paper */
export function safeTldrStr(paper) {
  if (!paper?.tldr) return "";
  if (typeof paper.tldr === "string") return paper.tldr.trim();
  if (typeof paper.tldr === "object" && paper.tldr.text) return String(paper.tldr.text).trim();
  return "";
}

/** @param {unknown} raw */
export function safeWebUrl(raw, httpsOnly = false) {
  try {
    const url = new URL(String(raw || "").trim());
    if (!(httpsOnly ? url.protocol === "https:" : ["https:", "http:"].includes(url.protocol))) return "";
    if (url.username || url.password) return "";
    return url.href;
  } catch {
    return "";
  }
}

/** @param {unknown} str */
export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Earlier runs can lack normalized candidates. The row, filters, details and
// batch actions must agree on which HTTPS links can be offered as PDFs.
/** @param {Paper} paper */
export function paperPdfUrls(paper) {
  if (!paper) return [];
  const urls = [paper.primary_pdf_url, ...(paper.candidate_pdf_urls || [])];
  const arxiv = paper.identifiers?.arxiv?.[0];
  if (arxiv) urls.push(`https://arxiv.org/pdf/${String(arxiv).replace(/\.pdf$/i, "")}.pdf`);
  if (paper.pdfUrl) urls.push(paper.pdfUrl);
  for (const { url } of paper.oa_locations || []) {
    if (url && !/(doi\.org|pubmed\.ncbi\.nlm\.nih\.gov|doaj\.org)\//i.test(url) &&
        (/\.pdf(\?.*)?$/i.test(url) || /\/(pdf|pdfdirect|articlepdf|article-pdf|bitstreams)\//i.test(url))) {
      urls.push(url);
    }
  }
  for (const link of paper.clickable_links || []) {
    if (link.isDirectPdf || link.kind === "pdf") urls.push(link.url);
  }
  return [...new Set(urls.map(url => safeWebUrl(url, true)).filter(Boolean))];
}

/** @param {Paper} paper */
export function hasDeepReadFiles(paper) {
  return Boolean(paper.doc2md_out_dir || paper.local_pdf_path || paper.epmc_saved_dir ||
    paper.sciverse_saved_dir || paper.epmc_suppl_files?.length || paper.sciverse_figure_files?.length);
}

/** @param {Paper} paper */
export function paperByline(paper, interactive = false) {
  const authors = paper.authors || [];
  const names = authors.slice(0, 5).map((a, idx) => interactive
    ? `<button type="button" class="author-chip" data-paper-key="${esc(paper.paper_key)}" data-author-idx="${idx}" title="查找 ${esc(a.name)} 的代表作">${esc(a.name)}</button>`
    : esc(a.name));
  if (authors.length > names.length) return names.join(", ") + ` 等 ${authors.length} 位作者`;
  return names.join(", ");
}

/** @param {Paper} paper */
export function paperFacts(paper) {
  const vr = paper.venue_rank || {};
  const badges = (vr.badges || []).map(b => String(b).replace(/^🏆\s*/, ""));
  const rank = badges.filter(b => /^(JCR|IF|CCF)\b/.test(b));
  if (!rank.length && badges[0]) rank.push(badges[0]);
  return [safeJournalStr(paper), paper.year, ...rank,
    paper.citation_count != null && `被引 ${paper.citation_count}`]
    .filter(Boolean).map(v => `<span>${esc(v)}</span>`).join("");
}

/** @param {Paper} p */
export function paperNotices(p) {
  const notices = [];
  if (p.handoff_stage === "excluded") notices.push("已排除");
  if (p.comment_corrections?.length) notices.push("存在撤稿或勘误记录");
  if (p.venue_rank?.warning) notices.push(`期刊预警 · ${p.venue_rank.warning}`);
  return notices.length ? `<span class="paper-warning">${esc(notices.join("，"))}</span>` : "";
}

// Counts describe the whole batch. The keyword narrows only the visible rows.
/** @type {Record<string, {label:string, title?:string, matches:(p:Paper)=>unknown}>} */
export const PAPER_FILTERS = {
  all: { label: "全部", matches: () => true },
  top_tier: {
    label: "顶刊/1区/Q1", title: "筛选中科院 1 区 / TOP / JCR Q1 / CCF-A / IF≥10 的顶刊文献",
    matches: p => p.venue_rank?.is_top_tier
  },
  has_pdf: { label: "有 PDF", matches: p => p.local_pdf_path || paperPdfUrls(p).length },
  not_in_zotero: { label: "未入 Zotero", matches: p => !p.zotero_match?.matched },
  has_abstract: { label: "含完整摘要", matches: p => p.abstract && String(p.abstract).trim() },
  excluded: { label: "已排除", matches: p => p.handoff_stage === "excluded" }
};

/** @param {Paper} paper @param {string} key */
export function matchesPaperFilter(paper, key) {
  if (paper.handoff_stage === "excluded" && key !== "all" && key !== "excluded") return false;
  return PAPER_FILTERS[key].matches(paper);
}

/** @param {Paper[]} papers @param {{resultKeyword?:string,resultFilter?:string,resultSort?:string}} state */
export function filterAndSortPapers(papers, state) {
  const kw = (state.resultKeyword || "").trim().toLowerCase();
  const flt = state.resultFilter || "all";
  const srt = state.resultSort || "default";

  const filtered = (papers || []).filter((p) => {
    if (!matchesPaperFilter(p, flt)) return false;
    if (kw) {
      const hay = [
        p.title || "",
        p.abstract || "",
        safeTldrStr(p),
        safeJournalStr(p),
        p.venue_rank?.summary || "",
        ...(p.venue_rank?.badges || []),
        ...(p.user_tags || []),
        p.user_note || "",
        ...(p.authors || []).map((a) => a.name || ""),
        ...(p.identifiers?.doi || []),
        String(p.year || "")
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    if (flt !== "excluded") {
      const aEx = a.handoff_stage === "excluded" ? 1 : 0;
      const bEx = b.handoff_stage === "excluded" ? 1 : 0;
      if (aEx !== bEx) return aEx - bEx;
    }
    if (srt === "recommended" || srt === "comprehensive") {
      const sa = computePaperRecommendScore(a);
      const sb = computePaperRecommendScore(b);
      if (sb !== sa) return sb - sa;
    } else if (srt === "citations_desc") {
      const ca = a.citation_count !== undefined && a.citation_count !== null ? Number(a.citation_count) : -1;
      const cb = b.citation_count !== undefined && b.citation_count !== null ? Number(b.citation_count) : -1;
      if (cb !== ca) return cb - ca;
    } else if (srt === "if_desc") {
      const ia = a.venue_rank?.if !== undefined && a.venue_rank?.if !== null ? Number(a.venue_rank.if) : -1;
      const ib = b.venue_rank?.if !== undefined && b.venue_rank?.if !== null ? Number(b.venue_rank.if) : -1;
      if (ib !== ia) return ib - ia;
    } else if (srt === "year_desc") {
      const ya = Number(a.year) || 0;
      const yb = Number(b.year) || 0;
      if (yb !== ya) return yb - ya;
    }
    return (a.index || 0) - (b.index || 0);
  });
}
