"""SciVerse open platform adapter: meta-search, semantic-search (agentic RAG), content, resource, relations, catalog & Paper Schema."""
from __future__ import annotations

from _sciverse_transport import (
    DEFAULT_BASE_URL as DEFAULT_BASE_URL,
    resolve_base_url as resolve_base_url,
    _configured_token as _configured_token,
    has_sciverse_token as has_sciverse_token,
    resolve_api_token as resolve_api_token,
    validate_resource_file_name as validate_resource_file_name,
    extract_markdown_figures as extract_markdown_figures,
    request_sciverse as request_sciverse,
)
from _sciverse_records import (
    _normalize_authors as _normalize_authors,
    _extract_arxiv_id as _extract_arxiv_id,
    normalize_sciverse_meta_paper as normalize_sciverse_meta_paper,
    normalize_sciverse_semantic_hit as normalize_sciverse_semantic_hit,
    normalize_sciverse_schema_paper as normalize_sciverse_schema_paper,
    _format_materials_markdown as _format_materials_markdown,
)

import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import quote

from _core import (InputError, RUN_EXIT_CODES, deduplicate, doi, ids, paper_years, prepare_out, record, unique, write_bundle)
from _providers import SourceError, plain_text

SCIVERSE_MODES = (
    "meta-search",
    "semantic-search",
    "content",
    "resource",
    "relations",
    "catalog",
    "schema-search",
    "schema-materials",
    "schema-entities",
    "schema-evidence",
    "schema-citations",
    "schema-in-paper",
)

SCIVERSE_COLLECTIONS = ("papers", "authors", "sources")
SEMANTIC_MODES = ("fast", "balanced", "quality")
BOOST_LEVELS = ("NONE", "MILD", "STRONG")
RELATION_TYPES = ("REFERENCES", "CITATIONS", "RELATED_WORKS", "references", "citations", "recommendations")
MATERIAL_GOALS = ("overview", "survey", "benchmark", "method", "reproduction")
EVIDENCE_GROUPS = (
    "citation_signal",
    "comparison_detail",
    "core_claim_result",
    "evidence_score",
    "formula",
    "reference_core",
    "reference_semantics",
    "resource",
    "schema_unit",
    "table_evidence",
)

SEMANTIC_MODE_MAP = {
    "fast": {"retrieval": "es"},
    "balanced": {"retrieval": "hybrid"},
    "quality": {"retrieval": "hybrid", "sub_queries": 3},
}


def _resolve_doc_id_from_query(client, query_or_id):
    text = str(query_or_id or "").strip()
    if not text:
        raise InputError("--doc-id or a paper DOI/title query is required for content mode")
    if re.fullmatch(r"[0-9a-f]{64}", text, re.I):
        return text.lower(), None
    clean_d = doi(text)
    if clean_d:
        res = request_sciverse(client, "POST", "/meta-search", payload={
            "filters": [{"field": "doi", "operator": "FILTER_OP_EQ", "value": clean_d}],
            "page_size": 3,
        })
        for item in (res.get("results") or []):
            if not isinstance(item, dict) or not item.get("doc_id"):
                continue
            item_doi = doi(item.get("doi")) or (
                doi(str(item.get("unique_id") or "").split(":", 1)[1])
                if str(item.get("unique_id") or "").lower().startswith("paper:10.")
                else None
            )
            if item_doi == clean_d:
                return str(item["doc_id"]).strip(), normalize_sciverse_meta_paper(item)
        raise SourceError(f"No SciVerse fulltext doc_id found for DOI '{clean_d}'", 404)
    if text.lower().startswith("paper:"):
        res = request_sciverse(client, "POST", "/meta-search", payload={
            "filters": [{"field": "unique_id", "operator": "FILTER_OP_EQ", "value": text}],
            "page_size": 3,
        })
        for item in (res.get("results") or []):
            if (
                isinstance(item, dict)
                and item.get("doc_id")
                and str(item.get("unique_id") or "").strip().lower() == text.lower()
            ):
                return str(item["doc_id"]).strip(), normalize_sciverse_meta_paper(item)
        raise SourceError(f"No SciVerse fulltext doc_id found for '{text}'", 404)
    # Fallback: try agentic-search to locate a paper with fulltext doc_id
    ag = request_sciverse(client, "POST", "/agentic-search", payload={"query": text, "top_k": 3})
    for hit in (ag.get("hits") or []):
        if isinstance(hit, dict) and hit.get("doc_id"):
            return str(hit["doc_id"]).strip(), normalize_sciverse_semantic_hit(hit)
    raise SourceError(f"No SciVerse fulltext doc_id found for '{text}'", 404)


def _resolve_schema_id_from_query(client, query_or_id):
    text = str(query_or_id or "").strip()
    if not text:
        raise InputError("--schema-id or a paper query/DOI is required")
    # If it looks like an explicit schema_id (contains :: or ends with -<hex>)
    if re.search(r"-[0-9a-f]{8,}$", text, re.I):
        return text, None
    clean_d = doi(text)
    payload = {"query": clean_d or text, "size": 5}
    res = request_sciverse(client, "POST", "/paper-schema/search", payload=payload)
    items = res.get("items") or []
    if clean_d:
        req_arxiv = _extract_arxiv_id(clean_d)
        for it in items:
            if not isinstance(it, dict) or not it.get("schema_id"):
                continue
            it_doi = doi(it.get("doi"))
            it_arxiv = _extract_arxiv_id(it_doi or it.get("doi"), schema_id_val=it.get("schema_id"))
            if it_doi == clean_d or (req_arxiv and it_arxiv and it_arxiv.lower() == req_arxiv.lower()):
                return str(it["schema_id"]).strip(), normalize_sciverse_schema_paper(it)
        raise SourceError(
            f"No exact Paper Schema record found for DOI '{clean_d}' (Paper Schema primarily covers 1M+ AI/CS conference & arXiv papers)",
            404,
        )
    for it in items:
        if isinstance(it, dict) and it.get("schema_id"):
            return str(it["schema_id"]).strip(), normalize_sciverse_schema_paper(it)
    raise SourceError(f"No Paper Schema record found for '{text}' (Paper Schema primarily covers 1M+ AI/CS conference & arXiv papers)", 404)


def _download_figure_resources(client, out_dir, figure_refs, max_figures=8):
    fig_dir = out_dir / "figures"
    targets = list(enumerate((figure_refs or [])[:max_figures], 1))

    def download_one(idx, fig):
        fname = fig["file_name"] if isinstance(fig, dict) else str(fig)
        alt = fig.get("alt", "") if isinstance(fig, dict) else ""
        try:
            safe_fname = validate_resource_file_name(fname)
            bin_res = request_sciverse(client, "GET", "/resource", params={"file_name": safe_fname}, binary=True)
            ext = Path(safe_fname).suffix.lower()
            if ext not in (".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg"):
                guessed = mimetypes.guess_extension(bin_res["content_type"] or "") or ".jpg"
                ext = ".jpg" if guessed == ".jpe" else guessed
            stem = re.sub(r"[^A-Za-z0-9_-]+", "_", Path(safe_fname).stem).strip("_")[:48] or f"fig_{idx}"
            local_rel = f"figures/{idx:02d}_{stem}{ext}"
            fig_dir.mkdir(parents=True, exist_ok=True)
            (out_dir / local_rel).write_bytes(bin_res["bytes"])
            return {
                "index": idx,
                "alt": alt,
                "file_name": safe_fname,
                "local_path": local_rel,
                "content_type": bin_res["content_type"],
                "bytes": len(bin_res["bytes"]),
                "sha256": bin_res["sha256"],
            }
        except (SourceError, InputError):
            return None

    downloaded = []
    if len(targets) > 1 and bool(getattr(client, "allow_parallel", False)):
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=min(len(targets), 4)) as pool:
            futures = [pool.submit(download_one, idx, fig) for idx, fig in targets]
            for fut in futures:
                item = fut.result()
                if item is not None:
                    downloaded.append(item)
    else:
        for idx, fig in targets:
            item = download_one(idx, fig)
            if item is not None:
                downloaded.append(item)
    return downloaded


def _validate_sciverse_inputs(args, mode):
    query_text = (getattr(args, "query", None) or "").strip()
    target_id = (getattr(args, "id", None) or "").strip()
    doc_id = (getattr(args, "doc_id", None) or "").strip()
    schema_id = (getattr(args, "schema_id", None) or "").strip()
    collection = getattr(args, "collection", "papers") or "papers"
    if collection not in SCIVERSE_COLLECTIONS:
        raise InputError(f"collection must be one of {SCIVERSE_COLLECTIONS}")

    limit = getattr(args, "limit", 10)
    if not isinstance(limit, int) or not 1 <= limit <= 100:
        raise InputError("--limit must be between 1 and 100")

    y_from, y_to = paper_years(args)

    filters_adv = None
    if getattr(args, "filters", None):
        try:
            filters_adv = json.loads(args.filters)
        except ValueError as exc:
            raise InputError(f"--filters must be valid JSON: {exc}") from exc
        if not isinstance(filters_adv, (list, dict)):
            raise InputError("--filters must be a JSON array (for meta-search) or object (for semantic-search)")

    if mode == "semantic-search" and not query_text:
        raise InputError("semantic-search requires a natural-language query")
    if mode == "content" and not (doc_id or target_id or query_text):
        raise InputError("content mode requires --doc-id, --id, or query")
    if mode == "resource" and not (getattr(args, "file_name", None) or query_text):
        raise InputError("resource mode requires --file-name (or query as file_name)")
    if mode == "relations" and not (target_id or query_text):
        raise InputError("relations mode requires --id (unique_id or DOI) or query")
    if mode in ("schema-materials", "schema-citations", "schema-in-paper") and not (schema_id or target_id or query_text):
        raise InputError(f"{mode} requires --schema-id, --id, or query")
    if mode == "schema-in-paper" and not query_text and not getattr(args, "paragraph_ids", None) and not getattr(args, "markers", None):
        raise InputError("schema-in-paper requires a search query (or --paragraph-id / --marker)")

    return {
        "query_text": query_text,
        "target_id": target_id,
        "doc_id": doc_id,
        "schema_id": schema_id,
        "collection": collection,
        "limit": limit,
        "y_from": y_from,
        "y_to": y_to,
        "filters_adv": filters_adv,
    }


def _exec_meta_search(args, client, ctx, out, extra):
    collection = ctx["collection"]
    query_text = ctx["query_text"]
    target_id = ctx["target_id"]
    limit = ctx["limit"]
    y_from, y_to = ctx["y_from"], ctx["y_to"]
    filters_adv = ctx["filters_adv"]

    filters = []
    if getattr(args, "title_contains", None):
        filters.append({"field": "title", "operator": "FILTER_OP_CONTAINS", "value": args.title_contains.strip()})
    if getattr(args, "abstract_contains", None):
        filters.append({"field": "abstract", "operator": "FILTER_OP_CONTAINS", "value": args.abstract_contains.strip()})
    authors_filter = [a.strip() for a in (getattr(args, "authors", None) or []) if a and a.strip()]
    if authors_filter:
        filters.append({"field": "author", "operator": "FILTER_OP_IN", "value": authors_filter})
    journals_filter = [j.strip() for j in (getattr(args, "journals", None) or []) if j and j.strip()]
    if journals_filter:
        filters.append({"field": "publication_venue_name_unified", "operator": "FILTER_OP_IN", "value": journals_filter})
    subjects_filter = [s.strip() for s in (getattr(args, "subjects", None) or []) if s and s.strip()]
    if subjects_filter:
        filters.append({"field": "subjects", "operator": "FILTER_OP_IN", "value": subjects_filter})
    if y_from is not None and collection == "papers":
        filters.append({"field": "publication_published_year", "operator": "FILTER_OP_GTE", "value": y_from})
    if y_to is not None and collection == "papers":
        filters.append({"field": "publication_published_year", "operator": "FILTER_OP_LTE", "value": y_to})
    if target_id:
        clean_d = doi(target_id)
        if clean_d:
            filters.append({"field": "doi", "operator": "FILTER_OP_EQ", "value": clean_d})
        elif target_id.lower().startswith("paper:"):
            filters.append({"field": "unique_id", "operator": "FILTER_OP_EQ", "value": target_id})
        elif re.fullmatch(r"[0-9a-f]{64}", target_id, re.I):
            filters.append({"field": "doc_id", "operator": "FILTER_OP_EQ", "value": target_id.lower()})
    if getattr(args, "oa_only", False) and collection == "papers":
        filters.append({"field": "access_is_oa", "operator": "FILTER_OP_EQ", "value": "true"})
    if getattr(args, "language", None) and collection == "papers":
        filters.append({"field": "language", "operator": "FILTER_OP_EQ", "value": args.language.strip()})
    if isinstance(filters_adv, list):
        for f_item in filters_adv:
            if isinstance(f_item, dict) and f_item.get("field") and "value" in f_item:
                filters.append({"operator": "FILTER_OP_EQ", **f_item})

    page = max(1, int(getattr(args, "page", 1) or 1))
    page_size = min(50, max(1, limit))
    body = {"collection": collection, "page": page, "page_size": page_size}
    if query_text:
        body["query"] = query_text
    if filters:
        body["filters"] = filters

    sort_arg = (getattr(args, "sort", None) or "").strip().lower()
    sort_list = []
    if sort_arg in ("cited", "citation_count", "citations"):
        sort_list.append({"field": "cited_by_count" if collection != "papers" else "citation_count", "order": "SORT_ORDER_DESC"})
    elif sort_arg in ("date", "year", "newest"):
        sort_list.append({"field": "publication_published_year", "order": "SORT_ORDER_DESC"})
    elif sort_arg == "year_asc":
        sort_list.append({"field": "publication_published_year", "order": "SORT_ORDER_ASC"})
    elif sort_arg == "fwci":
        sort_list.append({"field": "fwci", "order": "SORT_ORDER_DESC"})
    elif sort_arg in ("influential", "influential_citation_count"):
        sort_list.append({"field": "influential_citation_count", "order": "SORT_ORDER_DESC"})
    elif sort_arg in ("references", "reference_count"):
        sort_list.append({"field": "reference_count", "order": "SORT_ORDER_DESC"})
    elif sort_arg in ("h_index", "h-index") and collection != "papers":
        sort_list.append({"field": "summary_stats.h_index", "order": "SORT_ORDER_DESC"})
    elif not query_text and collection == "papers":
        sort_list.append({"field": "publication_published_year", "order": "SORT_ORDER_DESC"})

    if sort_list:
        body["sort"] = sort_list
    elif query_text and collection == "papers":
        for boost_field in ("freshness_boost", "impact_boost", "language_affinity"):
            b_val = str(getattr(args, boost_field, "NONE") or "NONE").upper()
            if b_val in ("MILD", "STRONG"):
                body[boost_field] = b_val

    data = request_sciverse(client, "POST", "/meta-search", payload=body)
    raw_items = data.get("results") or []
    total_count = data.get("total_count")
    extra["total_count"] = total_count
    extra["collection"] = collection

    papers = []
    if collection == "papers":
        for item in raw_items[:limit]:
            p = normalize_sciverse_meta_paper(item)
            if p:
                papers.append(p)
        papers = deduplicate(papers)
    elif collection == "authors":
        candidates = []
        for item in raw_items[:limit]:
            if not isinstance(item, dict):
                continue
            aid = str(item.get("id") or "").strip().replace("https://openalex.org/", "")
            stats = item.get("summary_stats") if isinstance(item.get("summary_stats"), dict) else {}
            candidates.append({
                "provider": "sciverse",
                "author_id": aid,
                "name": plain_text(item.get("display_name") or item.get("name")) or aid,
                "orcid": item.get("orcid") or None,
                "works_count": int(item["works_count"]) if isinstance(item.get("works_count"), (int, float)) else None,
                "cited_by_count": int(item["cited_by_count"]) if isinstance(item.get("cited_by_count"), (int, float)) else None,
                "h_index": int(stats["h_index"]) if isinstance(stats.get("h_index"), (int, float)) else None,
                "affiliations": [plain_text(x) for x in (item.get("last_known_institutions") or []) if plain_text(x)],
            })
        extra["author_candidates"] = candidates
    elif collection == "sources":
        venues = []
        for item in raw_items[:limit]:
            if not isinstance(item, dict):
                continue
            stats = item.get("summary_stats") if isinstance(item.get("summary_stats"), dict) else {}
            venues.append({
                "id": item.get("id"),
                "display_name": item.get("display_name"),
                "type": item.get("type"),
                "issn": item.get("issn") or [],
                "issn_l": item.get("issn_l"),
                "is_oa": item.get("is_oa"),
                "is_in_doaj": item.get("is_in_doaj"),
                "works_count": int(item["works_count"]) if isinstance(item.get("works_count"), (int, float)) else None,
                "cited_by_count": int(item["cited_by_count"]) if isinstance(item.get("cited_by_count"), (int, float)) else None,
                "h_index": int(stats["h_index"]) if isinstance(stats.get("h_index"), (int, float)) else None,
                "mean_citedness_2yr": stats.get("2yr_mean_citedness"),
            })
        extra["source_venues"] = venues

    status_info = {
        "status": "ok",
        "fetched": len(raw_items),
        "total_count": total_count,
        "truncated": bool(isinstance(total_count, int) and total_count > len(raw_items)),
    }
    return papers, raw_items, status_info


def _exec_semantic_search(args, client, ctx, out, extra):
    sem_mode = getattr(args, "semantic_mode", "balanced") or "balanced"
    if sem_mode not in SEMANTIC_MODES:
        raise InputError(f"--semantic-mode must be one of {SEMANTIC_MODES}")
    body = {
        **SEMANTIC_MODE_MAP[sem_mode],
        "query": ctx["query_text"],
        "top_k": min(100, max(1, ctx["limit"])),
    }
    src_types = [s for s in (getattr(args, "source_types", None) or []) if s in ("pdf", "web")]
    if src_types:
        body["source_types"] = src_types
    sem_filters = dict(ctx["filters_adv"]) if isinstance(ctx["filters_adv"], dict) else {}
    authors_filter = [a.strip() for a in (getattr(args, "authors", None) or []) if a and a.strip()]
    if authors_filter:
        sem_filters["author"] = authors_filter
    journals_filter = [j.strip() for j in (getattr(args, "journals", None) or []) if j and j.strip()]
    if journals_filter:
        sem_filters["publication_venue_name_unified"] = journals_filter[0] if len(journals_filter) == 1 else journals_filter
    y_from, y_to = ctx["y_from"], ctx["y_to"]
    if y_from is not None or y_to is not None:
        yr_obj = {}
        if y_from is not None:
            yr_obj["gte"] = y_from
        if y_to is not None:
            yr_obj["lte"] = y_to
        sem_filters["publication_published_year"] = yr_obj
    if getattr(args, "language", None):
        sem_filters["lang"] = args.language.strip()
    doc_ids_scope = [d.strip().lower() for d in (getattr(args, "doc_ids", None) or []) if d and d.strip()]
    if ctx["doc_id"] and ctx["doc_id"].lower() not in doc_ids_scope:
        doc_ids_scope.append(ctx["doc_id"].lower())
    if doc_ids_scope:
        sem_filters["doc_id"] = doc_ids_scope
    if sem_filters:
        body["filters"] = sem_filters

    data = request_sciverse(client, "POST", "/agentic-search", payload=body)
    hits = data.get("hits") or []
    papers = deduplicate([p for h in hits if (p := normalize_sciverse_semantic_hit(h))])
    extra["semantic_mode"] = sem_mode
    extra["chunk_count"] = len(hits)
    extra["sciverse_chunks"] = [
        {
            "chunk_id": h.get("chunk_id"),
            "doc_id": h.get("doc_id"),
            "title": plain_text(h.get("title")),
            "year": h.get("publication_published_year"),
            "venue": plain_text(h.get("publication_venue_name_unified")),
            "offset": h.get("offset"),
            "page_no": h.get("page_no"),
            "score": round(float(h["score"]), 4) if isinstance(h.get("score"), (int, float)) else None,
            "chunk": plain_text(h.get("chunk")),
        }
        for h in hits[:30]
        if isinstance(h, dict)
    ]
    return papers, hits, {
        "status": "ok",
        "fetched": len(hits),
        "papers": len(papers),
        "truncated": len(hits) >= body["top_k"],
    }


def _exec_content(args, client, ctx, out, extra):
    query_text, target_id, doc_id, limit = ctx["query_text"], ctx["target_id"], ctx["doc_id"], ctx["limit"]
    resolved_doc_id, seed_paper = (doc_id, None) if doc_id else _resolve_doc_id_from_query(client, target_id or query_text)
    papers = [seed_paper] if seed_paper else []
    offset = max(0, int(getattr(args, "offset", 0) or 0))
    chars_limit = min(65536, max(200, int(getattr(args, "chars", 6000) or 6000)))
    data = request_sciverse(client, "GET", "/content", params={
        "doc_id": resolved_doc_id,
        "offset": offset,
        "limit": chars_limit,
    })
    text_content = str(data.get("text") or "")
    fig_refs = extract_markdown_figures(text_content)
    downloaded_figs = []
    if getattr(args, "download_figures", False) and fig_refs:
        downloaded_figs = _download_figure_resources(client, out, fig_refs, max_figures=min(12, limit))
    (out / "fulltext_excerpt.md").write_text(text_content + ("\n" if not text_content.endswith("\n") else ""), encoding="utf-8")
    content_summary = {
        "doc_id": resolved_doc_id,
        "title": seed_paper.get("title") if seed_paper else (query_text or target_id or resolved_doc_id),
        "doi": (seed_paper.get("identifiers", {}).get("doi") or [None])[0] if seed_paper else doi(target_id or query_text),
        "offset": offset,
        "limit": chars_limit,
        "chars_returned": len(text_content),
        "bytes_returned": data.get("bytes_returned"),
        "next_offset": data.get("next_offset"),
        "more": bool(data.get("more")),
        "text": text_content,
        "figure_refs": fig_refs,
        "downloaded_figures": downloaded_figs,
        "excerpt_file": "fulltext_excerpt.md",
    }
    extra["sciverse_content"] = content_summary
    return papers, [content_summary], {
        "status": "ok",
        "fetched": len(text_content),
        "figures_found": len(fig_refs),
        "figures_downloaded": len(downloaded_figs),
        "truncated": bool(data.get("more")),
    }


def _exec_resource(args, client, ctx, out, extra):
    raw_fname = getattr(args, "file_name", None) or ctx["query_text"]
    safe_fname = validate_resource_file_name(raw_fname)
    downloaded = _download_figure_resources(client, out, [{"alt": "resource", "file_name": safe_fname}], max_figures=1)
    if not downloaded:
        raise SourceError(f"Failed to download SciVerse resource: {safe_fname}", 404)
    extra["sciverse_resources"] = downloaded
    return [], downloaded, {"status": "ok", "fetched": len(downloaded), "truncated": False}


def _exec_relations(args, client, ctx, out, extra):
    raw_seed = ctx["target_id"] or ctx["query_text"]
    limit = ctx["limit"]
    clean_d = doi(raw_seed)
    unique_id = f"paper:{clean_d}" if clean_d else (raw_seed if raw_seed.lower().startswith("paper:") else "")
    if not unique_id:
        ms = request_sciverse(client, "POST", "/meta-search", payload={"query": raw_seed, "page_size": 3})
        for it in (ms.get("results") or []):
            if isinstance(it, dict) and it.get("unique_id"):
                unique_id = str(it["unique_id"]).strip()
                break
    if not unique_id:
        raise SourceError(f"Could not resolve SciVerse unique_id for '{raw_seed}'", 404)

    rel_raw = str(getattr(args, "relation", "REFERENCES") or "REFERENCES").strip()
    rel_upper_map = {
        "references": "REFERENCES",
        "citations": "CITATIONS",
        "recommendations": "RELATED_WORKS",
        "related_works": "RELATED_WORKS",
        "REFERENCES": "REFERENCES",
        "CITATIONS": "CITATIONS",
        "RELATED_WORKS": "RELATED_WORKS",
    }
    api_rel = rel_upper_map.get(rel_raw, "REFERENCES")
    rel_tag = {"REFERENCES": "references", "CITATIONS": "citations", "RELATED_WORKS": "recommendations"}[api_rel]
    page = max(1, int(getattr(args, "page", 1) or 1))
    page_size = min(50, max(1, limit))
    data = request_sciverse(client, "POST", "/meta-paper-relations", payload={
        "unique_id": unique_id,
        "relation": api_rel,
        "page": page,
        "page_size": page_size,
    })
    rel_items = data.get("items") or []
    seed_display_id = clean_d or unique_id

    sciverse_uids = [
        str(it["id"]).strip()
        for it in rel_items[:limit]
        if isinstance(it, dict) and str(it.get("id") or "").startswith("paper:")
    ]
    hydrated_by_uid = {}
    if sciverse_uids:
        try:
            hyd = request_sciverse(client, "POST", "/meta-search", payload={
                "filters": [{"field": "unique_id", "operator": "FILTER_OP_IN", "value": sciverse_uids[:50]}],
                "page_size": min(50, len(sciverse_uids)),
            })
            for h_item in (hyd.get("results") or []):
                if isinstance(h_item, dict) and h_item.get("unique_id"):
                    hp = normalize_sciverse_meta_paper(h_item)
                    if hp:
                        hydrated_by_uid[str(h_item["unique_id"]).strip()] = hp
        except SourceError:
            pass

    papers = []
    for it in rel_items[:limit]:
        if not isinstance(it, dict):
            continue
        rid = str(it.get("id") or "").strip()
        rtitle = plain_text(it.get("title")) or rid
        if rid in hydrated_by_uid:
            p = hydrated_by_uid[rid]
        else:
            r_doi = doi(rid.split(":", 1)[1] if rid.lower().startswith("paper:10.") else rid)
            r_oa = rid.rsplit("/", 1)[-1].upper() if "openalex.org/w" in rid.lower() else None
            p_ids = ids(doi=r_doi, openalex=r_oa, sciverse=rid if rid.startswith("paper:") else None)
            p = record("sciverse", rid, rtitle, None, p_ids, [], None, "journal-article")
            if r_doi:
                p["url"] = f"https://doi.org/{r_doi}"
        p["relations"] = unique((p.get("relations") or []) + [{"type": rel_tag, "seed": seed_display_id}])
        papers.append(p)
    papers = deduplicate(papers)
    total_count = data.get("total_count")
    extra["relation"] = rel_tag
    extra["seed_unique_id"] = unique_id
    extra["total_count"] = total_count
    return papers, rel_items, {
        "status": "ok",
        "fetched": len(rel_items),
        "total_count": total_count,
        "truncated": bool(isinstance(total_count, int) and total_count > page * page_size),
    }


def _exec_catalog(args, client, ctx, out, extra):
    collection = ctx["collection"]
    params = {
        "collection": collection,
        "include_sample_values": "true" if getattr(args, "sample_values", False) else "false",
    }
    if getattr(args, "field_stats", False):
        params["include_field_stats"] = "true"
    data = request_sciverse(client, "GET", "/meta-catalog", params=params)
    fields_list = data.get("fields") or []
    extra["sciverse_catalog"] = {
        "collection": collection,
        "field_count": len(fields_list),
        "default_fields": data.get("default_fields") or [],
        "filter_operators": data.get("filter_operators") or [],
        "fields": fields_list,
    }
    return [], fields_list, {"status": "ok", "fetched": len(fields_list), "truncated": False}


def _exec_schema_search(args, client, ctx, out, extra):
    query_text, target_id, limit = ctx["query_text"], ctx["target_id"], ctx["limit"]
    y_from, y_to, filters_adv = ctx["y_from"], ctx["y_to"], ctx["filters_adv"]
    body = {"size": min(50, max(1, limit))}
    if query_text:
        body["query"] = query_text
    ps_filters = dict(filters_adv) if isinstance(filters_adv, dict) else {}
    if y_from is not None:
        ps_filters["year_from"] = y_from
    if y_to is not None:
        ps_filters["year_to"] = y_to
    if getattr(args, "has_code", False):
        ps_filters["has_code"] = True
    if getattr(args, "has_data", False):
        ps_filters["has_data"] = True
    explicit_doi = doi(target_id) if target_id else (doi(query_text) if query_text else None)
    if target_id and explicit_doi:
        ps_filters["doi"] = explicit_doi
    if ps_filters:
        body["filters"] = ps_filters
    if not body.get("query") and not body.get("filters"):
        raise InputError("schema-search requires a query or filter")

    data = request_sciverse(client, "POST", "/paper-schema/search", payload=body)
    items = data.get("items") or []
    if explicit_doi:
        req_arxiv = _extract_arxiv_id(explicit_doi)
        items = [
            it for it in items
            if isinstance(it, dict) and (
                doi(it.get("doi")) == explicit_doi
                or (req_arxiv and (_extract_arxiv_id(it.get("doi"), schema_id_val=it.get("schema_id")) or "").lower() == req_arxiv.lower())
            )
        ]
    papers = deduplicate([p for it in items[:limit] if (p := normalize_sciverse_schema_paper(it))])
    extra["total"] = len(items) if explicit_doi else data.get("total")
    return papers, items, {
        "status": "not_found" if (explicit_doi and not papers) else "ok",
        "fetched": len(items),
        "truncated": False if explicit_doi else bool(data.get("next_cursor")),
    }


def _exec_schema_materials(args, client, ctx, out, extra):
    goal = getattr(args, "goal", "reproduction") or "reproduction"
    if goal not in MATERIAL_GOALS:
        raise InputError(f"--goal must be one of {MATERIAL_GOALS}")
    schema_ids = [s.strip() for s in (getattr(args, "schema_ids", None) or []) if s and s.strip()]
    if ctx["schema_id"] and ctx["schema_id"] not in schema_ids:
        schema_ids.insert(0, ctx["schema_id"])
    if not schema_ids:
        resolved_sid, _ = _resolve_schema_id_from_query(client, ctx["target_id"] or ctx["query_text"])
        schema_ids = [resolved_sid]

    data = request_sciverse(client, "POST", "/paper-schema/materials", payload={
        "schema_ids": schema_ids[:20],
        "goal": goal,
        "include_relation_context": True,
        "per_schema_entity_limit": min(100, max(10, int(getattr(args, "entity_limit", 40) or 40))),
        "per_schema_relation_limit": min(100, max(10, int(getattr(args, "relation_limit", 40) or 40))),
        "per_schema_attribute_limit": min(150, max(10, int(getattr(args, "evidence_limit", 60) or 60))),
        "per_schema_term_limit": 25,
    })
    mat_items = data.get("items") or []
    papers = deduplicate([
        p for m_item in mat_items
        if isinstance(m_item, dict) and isinstance(m_item.get("schema_paper"), dict)
        and (p := normalize_sciverse_schema_paper(m_item["schema_paper"]))
    ])
    md_text = _format_materials_markdown(mat_items, goal)
    (out / "schema_materials.md").write_text(md_text, encoding="utf-8")
    extra["sciverse_materials"] = {
        "goal": goal,
        "schema_ids": schema_ids[:20],
        "markdown_file": "schema_materials.md",
        "items": [
            {
                "schema_id": m.get("schema_id"),
                "found": m.get("found", True),
                "schema_paper": m.get("schema_paper"),
                "counts": m.get("counts"),
                "entities": (m.get("entities") or [])[:40],
                "relations": (m.get("relations") or [])[:35],
                "evidence": (m.get("evidence") or [])[:45],
                "terms": [t.get("term") if isinstance(t, dict) else str(t) for t in (m.get("terms") or [])[:25]],
            }
            for m in mat_items
            if isinstance(m, dict)
        ],
    }
    return papers, mat_items, {
        "status": "ok",
        "fetched": len(mat_items),
        "truncated": any(
            bool(c.get("truncated"))
            for m in mat_items if isinstance(m, dict)
            for c in (m.get("counts") or {}).values() if isinstance(c, dict)
        ),
    }


def _exec_schema_entities(args, client, ctx, out, extra):
    ent_types = [t.strip() for t in (getattr(args, "entity_types", None) or []) if t and t.strip()]
    schema_id, query_text, limit = ctx["schema_id"], ctx["query_text"], ctx["limit"]
    if schema_id and not query_text:
        params = {"size": min(100, max(1, limit))}
        if ent_types:
            params["entity_types"] = ent_types
        data = request_sciverse(client, "GET", f"/paper-schema/schemas/{quote(schema_id, safe='')}/entities", params=params)
    else:
        body = {"size": min(100, max(1, limit)), "hydrate_schema_papers": True}
        if query_text:
            body["query"] = query_text
        f_obj = {}
        if schema_id:
            f_obj["schema_ids"] = [schema_id]
        if ent_types:
            f_obj["entity_types"] = ent_types
        if f_obj:
            body["filters"] = f_obj
        data = request_sciverse(client, "POST", "/paper-schema/entities/search", payload=body)
    items = data.get("items") or []
    papers = deduplicate([
        p for it in items
        if isinstance(it, dict) and isinstance(it.get("schema_paper"), dict)
        and (p := normalize_sciverse_schema_paper(it["schema_paper"]))
    ])
    extra["sciverse_entities"] = items[:50]
    return papers, items, {"status": "ok", "fetched": len(items), "truncated": bool(data.get("next_cursor"))}


def _exec_schema_evidence(args, client, ctx, out, extra):
    raw_groups = [g.strip() for g in (getattr(args, "evidence_groups", None) or []) if g and g.strip()]
    groups = [g for g in raw_groups if g in EVIDENCE_GROUPS] or ["core_claim_result", "table_evidence", "comparison_detail", "formula", "resource"]
    body = {
        "groups": groups,
        "hydrate_schema_papers": True,
        "size": min(50, max(1, ctx["limit"])),
    }
    if ctx["query_text"]:
        body["query"] = ctx["query_text"]
    if ctx["schema_id"]:
        body["schema_ids"] = [ctx["schema_id"]]
    data = request_sciverse(client, "POST", "/paper-schema/evidence/search", payload=body)
    items = data.get("items") or []
    papers = []
    for it in items:
        if isinstance(it, dict) and isinstance(it.get("schema_paper"), dict):
            p = normalize_sciverse_schema_paper(it["schema_paper"])
            if p:
                ev_val = plain_text(it.get("value_text"))
                if ev_val and not p.get("search_snippet"):
                    p["search_snippet"] = f"[{','.join(it.get('hot_groups') or [])}] {ev_val}"
                papers.append(p)
    papers = deduplicate(papers)
    extra["sciverse_evidence"] = [
        {
            "schema_id": it.get("schema_id"),
            "attribute_id": it.get("attribute_id"),
            "key": it.get("key"),
            "path": it.get("path"),
            "groups": it.get("hot_groups") or it.get("groups") or [],
            "value_text": plain_text(it.get("value_text")),
            "paper_title": plain_text((it.get("schema_paper") or {}).get("title")) if isinstance(it.get("schema_paper"), dict) else None,
        }
        for it in items[:40]
        if isinstance(it, dict)
    ]
    return papers, items, {"status": "ok", "fetched": len(items), "truncated": bool(data.get("next_cursor"))}


def _exec_schema_citations(args, client, ctx, out, extra):
    schema_id, target_id, query_text, limit = ctx["schema_id"], ctx["target_id"], ctx["query_text"], ctx["limit"]
    resolved_sid, seed_paper = (schema_id, None) if schema_id else _resolve_schema_id_from_query(client, target_id or query_text)
    papers = [seed_paper] if seed_paper else []
    direction = getattr(args, "direction", "outbound") or "outbound"
    if direction not in ("outbound", "inbound"):
        direction = "outbound"
    depth = min(3, max(1, int(getattr(args, "depth", 1) or 1)))
    summary_data = request_sciverse(client, "GET", f"/paper-schema/schemas/{quote(resolved_sid, safe='')}/citation-summary")
    graph_data = request_sciverse(client, "GET", f"/paper-schema/schemas/{quote(resolved_sid, safe='')}/citation-graph", params={
        "direction": direction,
        "depth": depth,
        "max_nodes": min(100, max(10, limit * 3)),
        "max_edges": min(200, max(20, limit * 6)),
    })
    nodes = graph_data.get("nodes") or []
    edges = graph_data.get("edges") or []
    rel_tag = "references" if direction == "outbound" else "citations"
    for n in nodes:
        if not isinstance(n, dict):
            continue
        sp = n.get("schema_paper") if isinstance(n.get("schema_paper"), dict) else n
        p = normalize_sciverse_schema_paper(sp)
        if p:
            if n.get("schema_id") != resolved_sid:
                p["relations"] = unique((p.get("relations") or []) + [{"type": rel_tag, "seed": resolved_sid}])
            papers.append(p)
    papers = deduplicate(papers)
    extra["sciverse_citation_graph"] = {
        "root_schema_id": resolved_sid,
        "direction": direction,
        "depth": depth,
        "summary": summary_data,
        "node_count": len(nodes),
        "edge_count": len(edges),
        "edges": edges[:100],
        "truncated": bool(graph_data.get("truncated")),
    }
    return papers, nodes, {
        "status": "ok",
        "fetched": len(nodes),
        "edges": len(edges),
        "truncated": bool(graph_data.get("truncated")),
    }


def _exec_schema_in_paper(args, client, ctx, out, extra):
    schema_id, target_id, query_text, limit = ctx["schema_id"], ctx["target_id"], ctx["query_text"], ctx["limit"]
    resolved_sid, seed_paper = (schema_id, None) if schema_id else _resolve_schema_id_from_query(client, target_id)
    papers = [seed_paper] if seed_paper else []
    para_ids = [p.strip() for p in (getattr(args, "paragraph_ids", None) or []) if p and p.strip()]
    markers = [int(m) for m in (getattr(args, "markers", None) or []) if str(m).strip().isdigit()]
    window = min(5, max(0, int(getattr(args, "window", 1) or 1)))
    if para_ids or markers:
        body = {"window": window, "max_segments": min(50, max(5, limit * 2))}
        if para_ids:
            body["paragraph_ids"] = para_ids
        else:
            body["schema_id"] = resolved_sid
            body["marker_nums"] = markers
        data = request_sciverse(client, "POST", "/paper-schema/resolve-provenance", payload=body)
    else:
        body = {
            "schema_id": resolved_sid,
            "query": query_text,
            "top_k": min(25, max(1, limit)),
            "window": window,
        }
        if getattr(args, "section_hint", None):
            body["section_hint"] = args.section_hint.strip()
        data = request_sciverse(client, "POST", "/paper-schema/search-in-schema", payload=body)
    segments = data.get("segments") or []
    extra["sciverse_in_paper"] = {
        "schema_id": resolved_sid,
        "query": query_text or None,
        "segment_count": len(segments),
        "segments": segments[:40],
    }
    return papers, segments, {"status": "ok", "fetched": len(segments), "truncated": False}


_SCIVERSE_HANDLERS = {
    "meta-search": _exec_meta_search,
    "semantic-search": _exec_semantic_search,
    "content": _exec_content,
    "resource": _exec_resource,
    "relations": _exec_relations,
    "catalog": _exec_catalog,
    "schema-search": _exec_schema_search,
    "schema-materials": _exec_schema_materials,
    "schema-entities": _exec_schema_entities,
    "schema-evidence": _exec_schema_evidence,
    "schema-citations": _exec_schema_citations,
    "schema-in-paper": _exec_schema_in_paper,
}


def execute(args, client):
    resolve_api_token(client)
    resolve_base_url(client)
    mode = getattr(args, "mode", "meta-search") or "meta-search"
    if mode not in SCIVERSE_MODES:
        raise InputError(f"Unsupported SciVerse mode: {mode}")

    ctx = _validate_sciverse_inputs(args, mode)
    out = prepare_out(args.out)
    raw_start = len(client.raw)
    papers = []
    results_payload = []
    sources = {}
    source_key = f"sciverse:{mode}"
    extra = {"sciverse_mode": mode}

    try:
        papers, results_payload, sources[source_key] = _SCIVERSE_HANDLERS[mode](args, client, ctx, out, extra)
    except SourceError as exc:
        sources[source_key] = {
            "status": "error",
            "error": str(exc),
            "http_status": getattr(exc, "status", None),
            "fetched": len(papers),
            "truncated": True,
        }

    if getattr(args, "with_ranks", False) and papers:
        from _easyscholar import enrich_papers_with_ranks
        enrich_papers_with_ranks(client, papers, max_lookups=15)

    run = write_bundle(
        out,
        "sciverse",
        {
            "mode": mode,
            "collection": ctx["collection"] if mode in ("meta-search", "catalog") else None,
            "query": ctx["query_text"] or None,
            "id": ctx["target_id"] or None,
            "doc_id": ctx["doc_id"] or None,
            "schema_id": ctx["schema_id"] or None,
            "limit": ctx["limit"],
            "year_from": ctx["y_from"],
            "year_to": ctx["y_to"],
        },
        papers,
        sources,
        client.raw[raw_start:],
        client.redactor,
        results=results_payload,
        extra=extra,
    )
    return run, RUN_EXIT_CODES[run["status"]]
