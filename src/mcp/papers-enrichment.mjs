import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { getEffectiveConfig } from "./config.mjs";
import { buildClickableLinks, compactVenueRank, computePaperKey, computeResolvableSeedId, extractDoisFromText, extractDownloadablePdfUrls, normalizeAffiliationsList, normalizeUserTags, normalizeVenueCacheKey, pickCompatibleSources, samePaperIdentity, unpackJournalAndTldr } from "./paper-identity.mjs";
import { buildEvidencePdfOwnersMap, resolveVerifiedLocalPdfForPaper, scanSaveDirPdfIndex } from "./pdf-store.mjs";
import { runPython } from "./python-runner.mjs";
import { EASYSCHOLAR_CACHE_PATH, PAPER_SEARCH_PY, RUNS_DIR } from "./runtime-context.mjs";
import { readJsonSafe } from "./storage.mjs";
import { STAGE_LABELS } from "../shared/contracts.mjs";

function createEnrichContext(state, exportDir) {
  return {
    basketKeys: new Set((state?.basket || []).map((p) => p.paper_key || computePaperKey(p))),
    pdfIndex: scanSaveDirPdfIndex(exportDir),
    ownersByPath: buildEvidencePdfOwnersMap(state),
    rankCache: readJsonSafe(EASYSCHOLAR_CACHE_PATH, {}) || {}
  };
}

function enrichPapersList(papers, state, zoteroMatches = {}, runMeta = null, sharedCtx = null) {
  const ctx = sharedCtx || createEnrichContext(state);
  const { basketKeys, pdfIndex, ownersByPath, rankCache } = ctx;
  return (papers || []).map((rawP, idx) => {
    const key = rawP.paper_key || computePaperKey(rawP);
    const savedEv = state.evidenceMap?.[key] || {};
    const enrichedPatch = savedEv.enriched || {};
    const p = {
      ...rawP,
      ...enrichedPatch,
      identifiers: { ...(rawP.identifiers || {}), ...(enrichedPatch.identifiers || {}) },
      oa_locations: [...(rawP.oa_locations || []), ...(enrichedPatch.oa_locations || [])]
    };

    const unpacked = unpackJournalAndTldr(p);
    let venueRank = p.venue_rank || null;
    if (!venueRank && unpacked.journal) {
      const vKey = normalizeVenueCacheKey(unpacked.journal);
      if (vKey && rankCache[vKey]?.rank) {
        venueRank = rankCache[vKey].rank;
      }
    }
    venueRank = compactVenueRank(venueRank);
    const { localPdf, candidatePdf } = resolveVerifiedLocalPdfForPaper(
      { ...p, paper_key: key },
      state,
      pdfIndex,
      ownersByPath
    );

    let stage = savedEv.stage || p.handoff_stage || "discovered";
    if (
      (localPdf || runMeta?.fetchedPaperKey === key) &&
      stage !== "read" &&
      stage !== "identity_checked" &&
      stage !== "excluded"
    ) {
      stage = "file_obtained";
    }
    if (p.read === true && stage !== "excluded") {
      stage = "read";
    }
    const normalizedAuthors = (p.authors || []).map((a) => {
      const { raw_affiliation_strings, ...restAuthor } = a || {};
      return {
        ...restAuthor,
        affiliations: normalizeAffiliationsList(a?.affiliations)
      };
    });
    const relCorrections = (p.relations || []).filter(
      (r) => r && (r.type === "retraction" || r.type === "correction" || r.type === "is-retracted-by")
    );
    const combinedCorrections = [...(p.comment_corrections || []), ...relCorrections];
    const rawProbeMatch = zoteroMatches[key];
    const wasJustUndone =
      savedEv.zoteroUndoneKey &&
      rawProbeMatch?.itemKey === savedEv.zoteroUndoneKey &&
      Date.now() - (savedEv.zoteroUndoneAt || 0) < 10000;
    const baseZMatch = wasJustUndone
      ? null
      : rawProbeMatch ||
        savedEv.zoteroMatch ||
        p.zotero_match ||
        (p.local_matches?.length ? { matched: true, localMatches: p.local_matches } : null);
    const isPluginCreated = Boolean(baseZMatch?.itemKey && state.zoteroImports?.[baseZMatch.itemKey]);
    const zMatch = baseZMatch
      ? {
          ...baseZMatch,
          createdByPlugin: isPluginCreated,
          undoAvailable: isPluginCreated,
          attachmentKey: baseZMatch.attachmentKey || savedEv.zoteroMatch?.attachmentKey || null
        }
      : null;
    const candidatePdfUrls = extractDownloadablePdfUrls(p);
    const userTags = normalizeUserTags(
      savedEv.user_tags !== undefined ? savedEv.user_tags : p.user_tags !== undefined ? p.user_tags : []
    );
    const userNote =
      savedEv.user_note !== undefined
        ? String(savedEv.user_note || "")
        : p.user_note !== undefined
          ? String(p.user_note || "")
          : "";
    const epmcSavedDir = savedEv.epmc_saved_dir || p.epmc_saved_dir || null;
    const epmcSupplFiles = Array.isArray(savedEv.epmc_suppl_files)
      ? savedEv.epmc_suppl_files
      : Array.isArray(p.epmc_suppl_files)
        ? p.epmc_suppl_files
        : [];
    const sciverseSavedDir = savedEv.sciverse_saved_dir || p.sciverse_saved_dir || null;
    const sciverseFigureFiles = Array.isArray(savedEv.sciverse_figure_files)
      ? savedEv.sciverse_figure_files
      : Array.isArray(p.sciverse_figure_files)
        ? p.sciverse_figure_files
        : [];
    const sciverseExcerptPath = savedEv.sciverse_excerpt_path || p.sciverse_excerpt_path || null;
    const sciverseMaterialsPath = savedEv.sciverse_materials_path || p.sciverse_materials_path || null;
    const doc2mdOutDir =
      savedEv.doc2md_out_dir && existsSync(savedEv.doc2md_out_dir)
        ? savedEv.doc2md_out_dir
        : p.doc2md_out_dir && existsSync(p.doc2md_out_dir)
          ? p.doc2md_out_dir
          : null;
    const doc2mdMdPath =
      savedEv.doc2md_md_path && existsSync(savedEv.doc2md_md_path)
        ? savedEv.doc2md_md_path
        : p.doc2md_md_path && existsSync(p.doc2md_md_path)
          ? p.doc2md_md_path
          : null;
    const doc2mdSiOutDir =
      savedEv.doc2md_si_out_dir && existsSync(savedEv.doc2md_si_out_dir)
        ? savedEv.doc2md_si_out_dir
        : p.doc2md_si_out_dir && existsSync(p.doc2md_si_out_dir)
          ? p.doc2md_si_out_dir
          : null;
    const doc2mdJobId = savedEv.doc2md_job_id || p.doc2md_job_id || null;
    const { versions, conflicts, ...cleanP } = p;

    return {
      ...cleanP,
      journal: unpacked.journal,
      venue: unpacked.venue,
      journal_info: unpacked.journal_info,
      venue_rank: venueRank,
      tldr: unpacked.tldr,
      abstract_available: Boolean(p.abstract),
      authors: normalizedAuthors,
      comment_corrections: combinedCorrections,
      index: idx + 1,
      paper_key: key,
      resolvable_seed_id: computeResolvableSeedId(p),
      clickable_links: buildClickableLinks(p),
      candidate_pdf_urls: candidatePdfUrls,
      primary_pdf_url: candidatePdfUrls[0] || null,
      handoff_stage: stage,
      handoff_stage_label: STAGE_LABELS[stage] || stage,
      screening_basis: savedEv.basis || (p.abstract ? "abstract" : p.evidence_level || "metadata_only"),
      screening_reason: savedEv.reason ?? p.screening_reason ?? "",
      user_tags: userTags,
      user_note: userNote,
      local_pdf_path: localPdf,
      ...(candidatePdf && !localPdf ? { candidate_local_pdf_path: candidatePdf } : {}),
      ...(epmcSavedDir ? { epmc_saved_dir: epmcSavedDir } : {}),
      ...(epmcSupplFiles.length ? { epmc_suppl_files: epmcSupplFiles } : {}),
      ...(sciverseSavedDir ? { sciverse_saved_dir: sciverseSavedDir } : {}),
      ...(sciverseFigureFiles.length ? { sciverse_figure_files: sciverseFigureFiles } : {}),
      ...(sciverseExcerptPath ? { sciverse_excerpt_path: sciverseExcerptPath } : {}),
      ...(sciverseMaterialsPath ? { sciverse_materials_path: sciverseMaterialsPath } : {}),
      ...(doc2mdOutDir ? { doc2md_out_dir: doc2mdOutDir } : {}),
      ...(doc2mdMdPath ? { doc2md_md_path: doc2mdMdPath } : {}),
      ...(doc2mdSiOutDir ? { doc2md_si_out_dir: doc2mdSiOutDir } : {}),
      ...(doc2mdJobId ? { doc2md_job_id: doc2mdJobId } : {}),
      in_basket: basketKeys.has(key),
      zotero_match: zMatch
    };
  });
}


function parseRawItemToCandidatePaper(flatItem, idx, state, sharedCtx = null) {
  const verifiedDois = flatItem.verified_dois || [];
  const candidateDois = flatItem.extracted_dois || [];
  const yearMatch = String(flatItem.publicationDate || flatItem.filingDate || "").match(/\b(19|20)\d{2}\b/);
  const year = flatItem.year || (yearMatch ? Number(yearMatch[0]) : null);

  let authors = [];
  if (flatItem.inventor) {
    authors = String(flatItem.inventor)
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name, identifiers: {}, affiliations: flatItem.assignee ? [flatItem.assignee] : [] }));
  } else if (flatItem.author) {
    authors = String(flatItem.author)
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter((s) => s && !/^et al\.?$/i.test(s))
      .map((name) => ({ name, identifiers: {}, affiliations: [] }));
  } else if (flatItem.publicationInfo) {
    const cleanInfo = String(flatItem.publicationInfo).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const authorPart = cleanInfo.split(/\s+-\s+/)[0] || "";
    authors = authorPart
      .replace(/…/g, "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name, identifiers: {}, affiliations: [] }));
  }

  let venue = "";
  if (flatItem.publicationNumber) {
    venue = `Patent ${flatItem.publicationNumber}${flatItem.assignee ? ` (${flatItem.assignee})` : ""}`;
  } else if (flatItem.publicationInfo) {
    const cleanInfo = String(flatItem.publicationInfo).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const parts = cleanInfo.split(/\s+-\s+/);
    const rawVenue = (parts[1] || parts[0] || "Google Scholar").replace(/,?\s*\b(19|20)\d{2}\b\s*$/, "").trim();
    venue = rawVenue || "Google Scholar";
  } else if (flatItem.serper_type) {
    venue = `Serper (${flatItem.serper_type})`;
  }

  // Never populate identifiers.doi from snippet/text; snippet DOIs remain unverified clues in candidate_dois.
  const identifiers = {};
  if (verifiedDois.length) identifiers.doi = verifiedDois;
  if (flatItem.publicationNumber) identifiers.patent = [flatItem.publicationNumber];

  const oaLocations = [];
  if (flatItem.pdfUrl) {
    oaLocations.push({
      provider: flatItem.serper_type || "serper",
      url: flatItem.pdfUrl,
      license_status: "free_link",
      version: "fulltext_pdf"
    });
  }

  const rawPaper = {
    title: flatItem.title || flatItem.id || `检索条目 #${idx + 1}`,
    year,
    journal: venue,
    venue,
    authors,
    identifiers,
    ...(candidateDois.length ? { candidate_dois: candidateDois } : {}),
    citation_count: flatItem.citedBy ?? null,
    url: flatItem.link || flatItem.url || "",
    pdfUrl: flatItem.pdfUrl || null,
    oa_locations: oaLocations,
    evidence_level: "metadata_only",
    abstract: "",
    abstract_available: false,
    search_snippet: flatItem.snippet || flatItem.text || "",
    provenance: [{ provider: flatItem.serper_type ? `serper:${flatItem.serper_type}` : "raw_search" }]
  };

  return enrichPapersList([rawPaper], state, {}, null, sharedCtx)[0];
}

function normalizeRawResults(resultsRaw, state, sharedCtx = null) {
  let rawArray = [];
  let containerMeta = null;
  if (Array.isArray(resultsRaw)) {
    rawArray = resultsRaw;
  } else if (resultsRaw && typeof resultsRaw === "object" && Array.isArray(resultsRaw.results)) {
    rawArray = resultsRaw.results;
    containerMeta = {
      provider: resultsRaw.provider || "serper",
      type: resultsRaw.type || "scholar",
      queries: resultsRaw.queries || []
    };
  } else {
    return [];
  }
  const ctx = sharedCtx || createEnrichContext(state);

  return rawArray.map((item, idx) => {
    const isWrappedSerper =
      item && typeof item === "object" && item.data && typeof item.data === "object" && !item.title;
    const flat = isWrappedSerper
      ? {
          ...item.data,
          serper_type: item.type || containerMeta?.type || "scholar",
          query_index: item.query_index ?? 0,
          page: item.page ?? 1
        }
      : {
          ...item,
          serper_type: item?.type || containerMeta?.type || undefined
        };

    const entityDoi = Array.isArray(flat.entities)
      ? flat.entities.find((e) => e?.type === "publication" && e?.properties?.doi)?.properties?.doi
      : null;
    const verifiedText = entityDoi
      ? String(entityDoi)
      : [flat.url, flat.link, flat.doi].filter(Boolean).join(" ");
    const verifiedDois = extractDoisFromText(verifiedText);
    const snippetText = entityDoi
      ? String(entityDoi)
      : [flat.url, flat.link, flat.doi, flat.snippet, flat.text ? String(flat.text).split(/\n##\s+References\b/i)[0] : ""]
          .filter(Boolean)
          .join(" ");
    const extractedDois = extractDoisFromText(snippetText);
    const enrichedItem = {
      ...flat,
      index: idx + 1,
      verified_dois: verifiedDois,
      extracted_dois: extractedDois
    };
    // General web/maps/shop snippets can mention unrelated DOIs and are not paper identities.
    enrichedItem.candidate_paper = flat.serper_type === "scholar"
      ? parseRawItemToCandidatePaper(enrichedItem, idx, state, ctx) : null;
    return enrichedItem;
  });
}


async function enrichPaperAbstractAndMetadata(paper) {
  const seedId = paper?.resolvable_seed_id || paper?.identifiers?.doi?.[0] || "";
  const titleQuery = String(paper?.title || "").trim();
  const tempOut = join(RUNS_DIR, `.enrich-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  let bestPaper = null;

  try {
    if (seedId) {
      const allSrcs = pickCompatibleSources(seedId, true);
      const fastSrcs = allSrcs.filter((s) => s !== "semantic-scholar");
      if (fastSrcs.length > 0) {
        await runPython(PAPER_SEARCH_PY, ["lookup", seedId, "--sources", fastSrcs.join(","), "--out", tempOut], 35000);
        const found = readJsonSafe(join(tempOut, "papers.json"), []);
        if (Array.isArray(found)) bestPaper = found.find((candidate) => samePaperIdentity(paper, candidate)) || null;
        rmSync(tempOut, { recursive: true, force: true });
      }
      if ((!bestPaper || !bestPaper.abstract) && allSrcs.includes("semantic-scholar")) {
        await runPython(PAPER_SEARCH_PY, ["lookup", seedId, "--sources", "semantic-scholar", "--out", tempOut], 35000);
        const s2Found = readJsonSafe(join(tempOut, "papers.json"), []).filter((candidate) => samePaperIdentity(paper, candidate));
        if (Array.isArray(s2Found) && s2Found[0]) {
          bestPaper = bestPaper
            ? {
                ...bestPaper,
                abstract: bestPaper.abstract || s2Found[0].abstract || null,
                tldr: bestPaper.tldr || s2Found[0].tldr || null,
                oa_locations: [...(bestPaper.oa_locations || []), ...(s2Found[0].oa_locations || [])],
                identifiers: { ...(bestPaper.identifiers || {}), ...(s2Found[0].identifiers || {}) }
              }
            : s2Found[0];
        }
        rmSync(tempOut, { recursive: true, force: true });
      }
    }

    // If still no abstract, try Europe PMC by DOI/ID or title
    if ((!bestPaper || !bestPaper.abstract) && (seedId || titleQuery)) {
      const epmcOut = `${tempOut}-epmc`;
      const epmcArgs = ["epmc", "--limit", "3", "--out", epmcOut];
      if (seedId && /^(10\.\d{4,9}\/|pmid:|pmcid:|PMC\d+)/i.test(seedId)) {
        epmcArgs.push("--id", seedId);
      } else if (titleQuery) {
        epmcArgs.push(titleQuery);
      }
      await runPython(PAPER_SEARCH_PY, epmcArgs, 35000);
      const epmcFound = readJsonSafe(join(epmcOut, "papers.json"), []);
      if (Array.isArray(epmcFound) && epmcFound.length > 0) {
        const match = epmcFound.find((candidate) => samePaperIdentity(paper, candidate));
        if (match) {
          bestPaper = bestPaper
            ? {
                ...bestPaper,
                abstract: bestPaper.abstract || match.abstract || null,
                oa_locations: [...(bestPaper.oa_locations || []), ...(match.oa_locations || [])],
                identifiers: { ...(bestPaper.identifiers || {}), ...(match.identifiers || {}) }
              }
            : match;
        }
      }
      rmSync(epmcOut, { recursive: true, force: true });
    }

    // If still no abstract and SciVerse is configured, try SciVerse meta-search by DOI or title
    if ((!bestPaper || !bestPaper.abstract) && getEffectiveConfig().status.sciverse_api_key?.configured && (seedId || titleQuery)) {
      const svOut = `${tempOut}-sciverse`;
      const svArgs = ["sciverse", "--mode", "meta-search", "--limit", "3", "--out", svOut];
      if (seedId && /^10\.\d{4,9}\//i.test(seedId)) {
        svArgs.push("--id", seedId);
      } else if (titleQuery) {
        svArgs.push(titleQuery);
      }
      await runPython(PAPER_SEARCH_PY, svArgs, 35000);
      const svFound = readJsonSafe(join(svOut, "papers.json"), []);
      if (Array.isArray(svFound) && svFound.length > 0) {
        const match = svFound.find((candidate) => samePaperIdentity(paper, candidate));
        if (match) {
          bestPaper = bestPaper
            ? {
                ...bestPaper,
                abstract: bestPaper.abstract || match.abstract || null,
                sciverse_doc_id: bestPaper.sciverse_doc_id || match.sciverse_doc_id || null,
                sciverse_unique_id: bestPaper.sciverse_unique_id || match.sciverse_unique_id || null,
                fwci: bestPaper.fwci ?? match.fwci ?? null,
                oa_locations: [...(bestPaper.oa_locations || []), ...(match.oa_locations || [])],
                identifiers: { ...(bestPaper.identifiers || {}), ...(match.identifiers || {}) }
              }
            : match;
        }
      }
      rmSync(svOut, { recursive: true, force: true });
    }

    // If still no abstract and we only had a title (e.g. Google Scholar item without DOI), search OpenAlex + S2
    if ((!bestPaper || !bestPaper.abstract) && !seedId && titleQuery) {
      const srchOut = `${tempOut}-srch`;
      await runPython(
        PAPER_SEARCH_PY,
        ["search", titleQuery, "--sources", "openalex,semantic-scholar", "--limit", "3", "--out", srchOut],
        45000
      );
      const srchFound = readJsonSafe(join(srchOut, "papers.json"), []);
      if (Array.isArray(srchFound) && srchFound.length > 0) {
        const match = srchFound.find((candidate) => samePaperIdentity(paper, candidate));
        if (match) bestPaper = match;
      }
      rmSync(srchOut, { recursive: true, force: true });
    }
  } finally {
    try {
      if (existsSync(tempOut)) rmSync(tempOut, { recursive: true, force: true });
    } catch {}
  }

  if (!bestPaper) {
    throw new Error("跨源查询未找到更多题录或摘要信息（可能该出版商未公开摘要元数据）。");
  }

  const unpacked = unpackJournalAndTldr(bestPaper);
  const enriched = {
    ...(bestPaper.abstract ? { abstract: bestPaper.abstract, abstract_available: true, evidence_level: "abstract" } : {}),
    ...(unpacked.tldr ? { tldr: unpacked.tldr } : {}),
    ...(unpacked.journal ? { journal: unpacked.journal, venue: unpacked.venue } : {}),
    ...(bestPaper.citation_count !== undefined && bestPaper.citation_count !== null
      ? { citation_count: bestPaper.citation_count }
      : {}),
    ...(bestPaper.reference_count !== undefined && bestPaper.reference_count !== null
      ? { reference_count: bestPaper.reference_count }
      : {}),
    ...(bestPaper.authors?.length ? { authors: bestPaper.authors } : {}),
    identifiers: bestPaper.identifiers || {},
    oa_locations: bestPaper.oa_locations || []
  };

  return enriched;
}

export { createEnrichContext, enrichPaperAbstractAndMetadata, enrichPapersList, normalizeRawResults };
