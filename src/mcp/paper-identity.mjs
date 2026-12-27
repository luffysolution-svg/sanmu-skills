function formatAffiliationItem(aff) {
  if (!aff) return "";
  if (typeof aff === "string") return aff.trim();
  if (typeof aff === "object") {
    const name = aff.display_name || aff.name || aff.institution || "";
    const country = aff.country_code ? ` (${aff.country_code})` : "";
    return name ? `${name}${country}` : "";
  }
  return String(aff);
}

function normalizeAffiliationsList(affiliations) {
  if (!Array.isArray(affiliations)) return [];
  const uniqueList = [...new Set(affiliations.map(formatAffiliationItem).filter(Boolean))];
  if (uniqueList.length <= 1) return uniqueList;
  const shortInsts = uniqueList
    .filter((s) => s.length <= 68)
    .map((s) => s.replace(/\s*\([A-Z]{2}\)\s*$/, "").trim().toLowerCase())
    .filter((s) => s.length >= 6);
  if (!shortInsts.length) return uniqueList;
  return uniqueList.filter((item) => {
    if (item.length <= 75) return true;
    const normItem = item.replace(/[\u2010-\u2015]/g, "-").toLowerCase();
    return !shortInsts.some((inst) => normItem.includes(inst));
  });
}

function normalizeDoi(value) {
  return String(value || "")
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
    .replace(/[.,;:)\]>]+$/, "")
    .replace(/\/(?:full|pdf|epdf|pdfdirect|abs|abstract|html|meta|suppl|figures|references|citations)(?:[/?#].*)?$/i, "")
    .replace(/^(10\.1021\/[^/\s]+)\/\d{5,}$/i, "$1")
    .toLowerCase();
}

function samePaperIdentity(target, candidate) {
  const a = target?.identifiers || {};
  const b = candidate?.identifiers || {};
  const aDois = (a.doi || []).map(normalizeDoi);
  const bDois = (b.doi || []).map(normalizeDoi);
  if (aDois.length && bDois.length) return aDois.some((id) => bDois.includes(id));
  for (const ns of ["openalex", "semantic_scholar", "pmid", "pmcid", "arxiv", "sciverse", "sciverse_doc", "sciverse_schema"]) {
    const normalized = (values) => (values || []).map((v) => String(v).toLowerCase().replace(/^https?:\/\/openalex\.org\//, ""));
    if (normalized(a[ns]).some((id) => normalized(b[ns]).includes(id))) return true;
  }
  const titleKey = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const title = titleKey(target?.title);
  return Boolean(title && title === titleKey(candidate?.title) && (!target.year || !candidate.year || target.year === candidate.year));
}

function computePaperKey(paper) {
  const ids = paper?.identifiers || {};
  if (ids.doi?.[0]) return `doi:${normalizeDoi(ids.doi[0])}`;
  if (ids.openalex?.[0]) return `openalex:${String(ids.openalex[0]).replace(/^https?:\/\/openalex\.org\//i, "")}`;
  if (ids.semantic_scholar?.[0]) return `s2:${ids.semantic_scholar[0]}`;
  if (ids.pmcid?.[0]) return `pmcid:${ids.pmcid[0]}`;
  if (ids.pmid?.[0]) return `pmid:${ids.pmid[0]}`;
  if (ids.arxiv?.[0]) return `arxiv:${ids.arxiv[0]}`;
  if (ids.sciverse?.[0]) return `sciverse:${ids.sciverse[0]}`;
  if (ids.sciverse_schema?.[0]) return `sciverse_schema:${ids.sciverse_schema[0]}`;
  if (ids.sciverse_doc?.[0]) return `sciverse_doc:${ids.sciverse_doc[0]}`;
  if (ids.patent?.[0]) return `patent:${ids.patent[0]}`;
  const normTitle = String(paper?.title || "")
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fa5]+/g, "")
    .slice(0, 64);
  return `title:${normTitle || "unknown"}-${paper?.year || "na"}`;
}

function computeResolvableSeedId(paper) {
  const ids = paper?.identifiers || {};
  if (ids.doi?.[0]) return String(ids.doi[0]);
  if (ids.openalex?.[0]) return `openalex:${String(ids.openalex[0]).replace(/^https?:\/\/openalex\.org\//i, "")}`;
  if (ids.semantic_scholar?.[0]) return `s2:${ids.semantic_scholar[0]}`;
  if (ids.pmid?.[0]) return `pmid:${ids.pmid[0]}`;
  if (ids.pmcid?.[0]) return `pmcid:${ids.pmcid[0]}`;
  if (ids.arxiv?.[0]) return `arxiv:${ids.arxiv[0]}`;
  if (ids.corpus_id?.[0]) return `corpusid:${ids.corpus_id[0]}`;
  if (ids.sciverse?.[0] && String(ids.sciverse[0]).toLowerCase().startsWith("paper:10.")) {
    return String(ids.sciverse[0]).slice(6);
  }
  return null;
}

function pickCompatibleSources(idStr, allowCrossref = false) {
  const s = String(idStr || "").trim();
  const low = s.toLowerCase();
  if (low.startsWith("openalex:") || /^w\d+$/i.test(s) || low.startsWith("pmcid:") || /^pmc\d+$/i.test(s)) {
    return ["openalex"];
  }
  if (
    low.startsWith("s2:") ||
    low.startsWith("semantic-scholar:") ||
    low.startsWith("arxiv:") ||
    low.startsWith("corpusid:")
  ) {
    return ["semantic-scholar"];
  }
  if (low.startsWith("pmid:")) {
    return ["openalex", "semantic-scholar"];
  }
  return allowCrossref ? ["openalex", "semantic-scholar", "crossref"] : ["openalex", "semantic-scholar"];
}

function isMachineTdmUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const u = rawUrl.trim().toLowerCase();
  return (
    u.includes("api.elsevier.com/content/article/") ||
    u.includes("api.wiley.com/onlinelibrary/tdm/") ||
    u.includes("syndication.highwire.org/") ||
    u.includes("harvest.aps.org/") ||
    u.includes("httpaccept=text/xml") ||
    u.includes("httpaccept=text/plain")
  );
}

function isLikelyLandingPageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return true;
  const trimmed = rawUrl.trim();
  const u = trimmed.toLowerCase();
  let parsedUrl;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return true;
  }
  const isArxivHost = parsedUrl.hostname.toLowerCase() === "arxiv.org";
  if (parsedUrl.protocol !== "https:" && !(parsedUrl.protocol === "http:" && isArxivHost)) return true;
  if (isMachineTdmUrl(u)) return true;
  if (
    /^https?:\/\/(dx\.)?doi\.org\//.test(u) ||
    u.includes("pubmed.ncbi.nlm.nih.gov/") ||
    u.includes("doaj.org/article/") ||
    u.includes("semanticscholar.org/paper/") ||
    u.includes("openalex.org/w") ||
    u.includes("europepmc.org/article/") ||
    u.includes("figshare.com/articles/") ||
    u.includes("hal.science/hal-") && !u.endsWith("/document") && !u.endsWith(".pdf") ||
    /ncbi\.nlm\.nih\.gov\/pmc\/articles\/pmc\d+\/?(\?.*)?$/.test(u) ||
    u.includes("link.aps.org/article/") ||
    u.includes("dl.acm.org/doi/10.") && !u.includes("/doi/pdf/")
  ) {
    return true;
  }
  return false;
}

function isLikelyDirectPdfUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const u = rawUrl.trim();
  const low = u.toLowerCase();
  if (isLikelyLandingPageUrl(u)) return false;
  if (/^https?:\/\/arxiv\.org\/(pdf|abs)\//i.test(u)) return true;
  if (/\.pdf([?#].*)?$/i.test(low)) return true;
  if (/\/(?:pdf|epdf|pdfdirect|articlepdf|article-pdf)(?:[/?#]|$)/i.test(low)) return true;
  if (
    low.includes("/bitstreams/") ||
    low.includes("delivery.cfm") ||
    low.includes("blobtype=pdf") ||
    low.includes("pdf=render")
  ) {
    return true;
  }
  return false;
}

function normalizeDirectPdfUrl(rawUrl) {
  const u = String(rawUrl || "").trim();
  const mAbs = u.match(/^https?:\/\/arxiv\.org\/abs\/([^\s?#]+)/i);
  if (mAbs) {
    return `https://arxiv.org/pdf/${mAbs[1].replace(/\.pdf$/i, "")}.pdf`;
  }
  const mPdf = u.match(/^https?:\/\/arxiv\.org\/pdf\/([^\s?#]+)/i);
  if (mPdf) {
    const clean = mPdf[1].replace(/\.pdf$/i, "");
    return `https://arxiv.org/pdf/${clean}.pdf`;
  }
  return u;
}

function extractDownloadablePdfUrls(paper) {
  const candidates = [];
  const seen = new Set();
  const pushUrl = (raw) => {
    if (!raw || !isLikelyDirectPdfUrl(raw)) return;
    const norm = normalizeDirectPdfUrl(raw);
    if (!norm.startsWith("https://")) return;
    if (seen.has(norm)) return;
    seen.add(norm);
    candidates.push(norm);
  };

  // 1. Prioritize arXiv direct PDFs (fast, reliable, no Cloudflare challenge)
  const ids = paper?.identifiers || {};
  for (const arx of ids.arxiv || []) {
    pushUrl(`https://arxiv.org/pdf/${String(arx).replace(/\.pdf$/i, "")}.pdf`);
  }

  // 2. Check oa_locations that are repository / arXiv bitstreams first
  for (const loc of paper?.oa_locations || []) {
    if (loc?.url && /arxiv\.org|dspace\.|osti\.gov|hal\.science.*\/document/i.test(loc.url)) {
      pushUrl(loc.url);
    }
  }

  // 3. Explicit pdfUrl and remaining oa_locations
  if (paper?.pdfUrl) pushUrl(paper.pdfUrl);
  for (const loc of paper?.oa_locations || []) {
    if (loc?.url) pushUrl(loc.url);
  }

  return candidates;
}

function unpackJournalAndTldr(paper) {
  let journalStr = "";
  let journalInfo = paper?.journal_info || null;
  if (paper?.journal && typeof paper.journal === "object") {
    journalStr = String(paper.journal.name || paper.venue || "").trim();
    journalInfo = paper.journal;
  } else if (typeof paper?.journal === "string") {
    journalStr = paper.journal.trim();
  }
  const venueStr =
    typeof paper?.venue === "string"
      ? paper.venue.trim()
      : paper?.venue && typeof paper.venue === "object"
        ? String(paper.venue.name || "").trim()
        : "";
  const finalJournal = journalStr || venueStr || "";

  let tldrStr = null;
  if (paper?.tldr && typeof paper.tldr === "object") {
    tldrStr = String(paper.tldr.text || "").trim() || null;
  } else if (typeof paper?.tldr === "string") {
    tldrStr = paper.tldr.trim() || null;
  }

  return {
    journal: finalJournal,
    venue: venueStr || finalJournal,
    journal_info: journalInfo,
    tldr: tldrStr
  };
}

function canonicalLinkDedupKey(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  const httpsUrl = s.replace(/^http:\/\//i, "https://").replace(/^https:\/\/dx\.doi\.org\//i, "https://doi.org/");
  const mPmc = httpsUrl.match(/^https:\/\/(?:www\.|pmc\.)?ncbi\.nlm\.nih\.gov\/pmc\/articles\/(?:PMC)?(\d+)\/?(?:\?tool=ebi)?$/i) ||
               httpsUrl.match(/^https:\/\/europepmc\.org\/articles?\/(?:pmc\/)?(?:PMC)?(\d+)\/?$/i);
  if (mPmc) return `pmc-page:${mPmc[1]}`;
  return httpsUrl.replace(/\/+$/, "").toLowerCase();
}

function describeLocationLinkLabel(url, provider, isPdf, licenseStatus) {
  const low = String(url || "").toLowerCase();
  let hostTag = provider || "web";
  if (low.includes("arxiv.org")) hostTag = "arXiv";
  else if (low.includes("pmc.ncbi.nlm.nih.gov") || low.includes("ncbi.nlm.nih.gov/pmc")) hostTag = "PMC";
  else if (low.includes("europepmc.org")) hostTag = "Europe PMC";
  else if (low.includes("mdpi.com")) hostTag = "MDPI";
  else if (low.includes("frontiersin.org")) hostTag = "Frontiers";
  else if (low.includes("nature.com")) hostTag = "Nature";
  else if (low.includes("springer.com")) hostTag = "Springer";
  else if (low.includes("wiley.com")) hostTag = "Wiley";
  else if (low.includes("acs.org")) hostTag = "ACS";
  else if (low.includes("rsc.org")) hostTag = "RSC";
  else if (low.includes("sciencedirect.com") || low.includes("elsevier.com")) hostTag = "Elsevier";
  else if (low.includes("figshare.com")) hostTag = "Figshare";
  else if (low.includes("zenodo.org")) hostTag = "Zenodo";
  else if (low.includes("osti.gov")) hostTag = "OSTI";
  else if (low.includes("hal.science")) hostTag = "HAL";
  else if (low.includes("doaj.org")) hostTag = "DOAJ";

  if (isPdf) return `OA PDF [${hostTag}]`;
  if (licenseStatus === "open") return `OA 网页 [${hostTag}]`;
  return `来源页 [${hostTag}]`;
}

function buildClickableLinks(paper) {
  const links = [];
  const seen = new Set();
  const add = (label, url, kind, isDirectPdf = false) => {
    if (!url || typeof url !== "string" || !url.startsWith("http")) return;
    if (isMachineTdmUrl(url)) return;
    const dedupKey = canonicalLinkDedupKey(url);
    if (!dedupKey || seen.has(dedupKey)) return;
    seen.add(dedupKey);
    links.push({ label, url, kind, isDirectPdf });
  };

  const ids = paper?.identifiers || {};
  for (const d of ids.doi || []) {
    add(`DOI: ${d}`, `https://doi.org/${d}`, "doi", false);
  }
  for (const oa of ids.openalex || []) {
    const cleanOa = String(oa).replace(/^https?:\/\/openalex\.org\//i, "");
    add(`OpenAlex: ${cleanOa}`, `https://openalex.org/${cleanOa}`, "openalex", false);
  }
  for (const s2 of ids.semantic_scholar || []) {
    add(`Semantic Scholar`, `https://www.semanticscholar.org/paper/${s2}`, "s2", false);
  }
  for (const pmid of ids.pmid || []) {
    add(`PubMed: ${pmid}`, `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`, "pmid", false);
  }
  for (const pmcid of ids.pmcid || []) {
    const cleanPmc = String(pmcid).toUpperCase().startsWith("PMC") ? String(pmcid).toUpperCase() : `PMC${pmcid}`;
    add(`Europe PMC: ${cleanPmc}`, `https://europepmc.org/article/PMC/${cleanPmc.replace(/^PMC/i, "")}`, "pmcid", false);
  }
  for (const arx of ids.arxiv || []) {
    const cleanArx = String(arx).replace(/\.pdf$/i, "");
    add(`arXiv 摘要: ${cleanArx}`, `https://arxiv.org/abs/${cleanArx}`, "arxiv", false);
    add(`arXiv PDF: ${cleanArx}`, `https://arxiv.org/pdf/${cleanArx}.pdf`, "pdf", true);
  }
  if (paper?.url) {
    add("原文/来源页", paper.url, "source", isLikelyDirectPdfUrl(paper.url));
  }
  if (paper?.pdfUrl) {
    add("PDF 直链", normalizeDirectPdfUrl(paper.pdfUrl), "pdf", isLikelyDirectPdfUrl(paper.pdfUrl));
  }
  for (const loc of paper?.oa_locations || []) {
    if (loc?.url && !isMachineTdmUrl(loc.url)) {
      const isPdf = isLikelyDirectPdfUrl(loc.url);
      const normUrl = isPdf ? normalizeDirectPdfUrl(loc.url) : loc.url;
      const tag = describeLocationLinkLabel(normUrl, loc.provider, isPdf, loc.license_status);
      add(tag, normUrl, isPdf ? "pdf" : "oa_page", isPdf);
    }
  }
  return links;
}


function normalizeUserTags(tags) {
  if (Array.isArray(tags)) {
    return [...new Set(tags.map((t) => String(t || "").trim()).filter(Boolean))].slice(0, 30);
  }
  if (typeof tags === "string") {
    return [...new Set(tags.split(/[,，;；]+/).map((t) => t.trim()).filter(Boolean))].slice(0, 30);
  }
  return [];
}

function normalizeVenueCacheKey(name) {
  return String(name || "")
    .replace(/\s*\((?:online|print|electronic|issn[^)]*)\)\s*$/i, "")
    .replace(/\s*\[[A-Z]\]\s*$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, " ")
    .trim();
}

function compactVenueRank(vr) {
  if (!vr || typeof vr !== "object") return null;
  const { official_all, official_select, custom_ranks, ...rest } = vr;
  return rest;
}


function extractDoisFromText(text) {
  if (!text) return [];
  const headText = String(text).split(/\n##\s+References\b/i)[0];
  const matches = headText.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/g) || [];
  return [...new Set(matches.map((m) => normalizeDoi(m)).filter((d) => /^10\.\d{4,9}\/\S+$/.test(d)))];
}


function countNormalizedResults(resultsRaw) {
  if (Array.isArray(resultsRaw)) return resultsRaw.length;
  if (resultsRaw && typeof resultsRaw === "object" && Array.isArray(resultsRaw.results)) {
    return resultsRaw.results.length;
  }
  return 0;
}


function formatBibtexKey(paper, idx = 1) {
  const firstAuthor = (paper.authors?.[0]?.name || "author")
    .split(/\s+/)
    .pop()
    .replace(/[^A-Za-z0-9]/g, "")
    .toLowerCase();
  const year = paper.year || "nd";
  const firstWord = (paper.title || "paper")
    .split(/\s+/)[0]
    .replace(/[^A-Za-z0-9]/g, "")
    .toLowerCase();
  return `${firstAuthor || "paper"}${year}${firstWord || idx}`;
}

function generateCitations(papers) {
  const bibtexBlocks = [];
  const gbtLines = [];
  const apaLines = [];
  const risBlocks = [];
  const usedKeys = new Set();
  const bibValue = (value) => String(value).replace(/[\r\n]+/g, " ").replace(/[{}]/g, (char) => `\\${char}`);
  const risLine = (tag, value) => (value ? `${tag}  - ${String(value).replace(/[\r\n]+/g, " ").trim()}` : null);

  (papers || []).forEach((p, idx) => {
    const baseKey = formatBibtexKey(p, idx + 1);
    let key = baseKey;
    for (let n = 2; usedKeys.has(key); n++) key = `${baseKey}${n}`;
    usedKeys.add(key);
    const authors = (p.authors || []).map((a) => (typeof a === "string" ? a : a?.name)).filter(Boolean);
    const bibAuthors = authors.join(" and ") || "Unknown";
    const doi = p.identifiers?.doi?.[0] || "";
    const unpacked = unpackJournalAndTldr(p);
    const journal = unpacked.journal;
    const ji = unpacked.journal_info && typeof unpacked.journal_info === "object" ? unpacked.journal_info : {};
    const volume = String(ji.volume || p.volume || "").trim();
    const issue = String(ji.issue || ji.number || p.issue || p.number || "").trim();
    const pages = String(ji.pages || p.pages || "").trim();
    const year = p.year || "";
    const title = p.title || "Untitled";
    const url = p.clickable_links?.[0]?.url || (doi ? `https://doi.org/${doi}` : p.url || "");
    const isPreprint = p.type === "preprint" || p.type === "posted-content";

    bibtexBlocks.push(
      [
        `@article{${key},`,
        `  title = {${bibValue(title)}},`,
        `  author = {${bibValue(bibAuthors)}},`,
        year ? `  year = {${bibValue(year)}},` : null,
        journal ? `  journal = {${bibValue(journal)}},` : null,
        volume ? `  volume = {${bibValue(volume)}},` : null,
        issue ? `  number = {${bibValue(issue)}},` : null,
        pages ? `  pages = {${bibValue(pages)}},` : null,
        doi ? `  doi = {${bibValue(doi)}},` : null,
        url ? `  url = {${bibValue(url)}}` : null,
        `}`
      ]
        .filter(Boolean)
        .join("\n")
    );

    const gbtAuthors =
      authors.length > 3 ? `${authors.slice(0, 3).join(", ")}, 等` : authors.join(", ") || "佚名";
    const gbtVolIssue = volume ? (issue ? `, ${volume}(${issue})` : `, ${volume}`) : "";
    const gbtPages = pages ? `: ${pages}` : "";
    gbtLines.push(
      `[${idx + 1}] ${gbtAuthors}. ${title}[J]. ${journal || "Academic Venue"}${year ? `, ${year}` : ""}${gbtVolIssue}${gbtPages}${doi ? `. DOI:${doi}` : ""}.`
    );

    const apaAuthors =
      authors.length > 5 ? `${authors.slice(0, 5).join(", ")}, et al.` : authors.join(", ") || "Unknown";
    apaLines.push(
      `${apaAuthors} (${year || "n.d."}). ${title}. *${journal || "Preprint / Venue"}*${volume ? `, ${volume}${issue ? `(${issue})` : ""}` : ""}${pages ? `, ${pages}` : ""}. ${doi ? `https://doi.org/${doi}` : url}`
    );

    const pageParts = pages ? pages.split(/[-–—]/).map((s) => s.trim()).filter(Boolean) : [];
    const risLines = [
      `TY  - ${isPreprint ? "UNPB" : "JOUR"}`,
      risLine("TI", title),
      ...authors.map((a) => risLine("AU", a)),
      risLine("PY", year),
      risLine("JO", journal),
      risLine("VL", volume),
      risLine("IS", issue),
      risLine("SP", pageParts[0] || ""),
      pageParts.length > 1 ? risLine("EP", pageParts[pageParts.length - 1]) : null,
      risLine("DO", doi),
      risLine("UR", url),
      risLine("AB", p.abstract || unpacked.tldr || ""),
      "ER  -"
    ].filter(Boolean);
    risBlocks.push(risLines.join("\n"));
  });

  return {
    bibtex: bibtexBlocks.join("\n\n"),
    gbt7714: gbtLines.join("\n"),
    apa: apaLines.join("\n\n"),
    ris: risBlocks.join("\n\n")
  };
}


function normalizeGraphNodeId(idOrKey) {
  const s = String(idOrKey || "").trim();
  if (!s) return "";
  const mDoi = s.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/);
  if (mDoi) return `doi:${mDoi[0].toLowerCase()}`;
  if (/^openalex:/i.test(s)) return `openalex:${s.replace(/^openalex:/i, "").toUpperCase()}`;
  if (/^W\d+$/i.test(s)) return `openalex:${s.toUpperCase()}`;
  if (/^(s2:|semantic-scholar:)/i.test(s)) return `s2:${s.replace(/^(s2:|semantic-scholar:)/i, "").toLowerCase()}`;
  return s.toLowerCase();
}

export { buildClickableLinks, compactVenueRank, computePaperKey, computeResolvableSeedId, countNormalizedResults, extractDoisFromText, extractDownloadablePdfUrls, generateCitations, normalizeAffiliationsList, normalizeDoi, normalizeGraphNodeId, normalizeUserTags, normalizeVenueCacheKey, pickCompatibleSources, samePaperIdentity, unpackJournalAndTldr };
