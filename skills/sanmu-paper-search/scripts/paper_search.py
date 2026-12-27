#!/usr/bin/env python3
"""Bounded scholarly metadata CLI (Python 3.10+, standard library only).

Examples:
  paper_search.py search "photothermal hydrogen" --out /path/to/work/runs/search-01
  paper_search.py lookup 10.1002/adma.202313513 --out /path/to/work/runs/lookup-01
  paper_search.py author "Jane Doe" --provider openalex --out /path/to/work/runs/authors-01
  paper_search.py author --author-id A123 --provider openalex --out /path/to/work/runs/author-papers-01
  paper_search.py related doi:10.1002/adma.202313513 --relation citations --out /path/to/work/runs/citations-01
  paper_search.py oa /path/to/work/runs/lookup-01 --out /path/to/work/runs/oa-01
  paper_search.py merge /path/to/work/runs/search-01 /path/to/work/runs/lookup-01 --zotero host-export.json --out /path/to/work/runs/merged-01
  paper_search.py check /path/to/work/runs/merged-01 --include-metadata
  paper_search.py diff /path/to/work/runs/search-01 /path/to/work/runs/merged-01 --out /path/to/work/runs/diff-01

Exit codes: 0 success, 1 partial, 2 invalid input, 3 no usable source, 4 failed integrity check.
All stdout is JSON. SciVerse may also use its local credentials file unless disabled.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import zipfile
from pathlib import Path

from _core import (InputError, PROVIDERS, RUN_EXIT_CODES, SCHEMA, Redactor, check_bundle, deduplicate, dumps,
                   load_papers, paper_years, prepare_out, unique, write_bundle, zotero_records)
from _providers import Client, Providers, SourceError, parse_id
from _serper import MODES, execute as execute_serper, page_budget, positive_page


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise InputError(message)


def bounded(value):
    try:
        number = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("limit must be an integer") from exc
    if not 1 <= number <= 20:
        raise argparse.ArgumentTypeError("limit must be between 1 and 20")
    return number


def sources(value):
    result = list(dict.fromkeys(value.split(",")))
    if not result or any(s not in PROVIDERS for s in result):
        raise argparse.ArgumentTypeError("sources must be comma-separated openalex,semantic-scholar,crossref")
    return result


def parser():
    p = Parser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = p.add_subparsers(dest="command", required=True)
    commands.add_parser("doctor", help="Show configuration presence as booleans, never credential values")
    cmd = commands.add_parser("serper", help="Official Serper routes; untrusted typed results, no paper normalization")
    cmd.add_argument("query", nargs="?")
    cmd.add_argument("--type", choices=MODES, default="search")
    cmd.add_argument("--url", help="Target URL for lens/webpage (sent as data to the fixed Serper endpoint)")
    cmd.add_argument("--limit", type=bounded, default=10, help="Local per-query total cap (1..20); does not set num")
    cmd.add_argument("--page", type=positive_page)
    cmd.add_argument("--pages", type=page_budget, default=1, help="Maximum sequential pages (1..3), stopping at local cap")
    cmd.add_argument("--params", help="Strict JSON object of allowed route parameters; scholar suppresses num")
    cmd.add_argument("--year-from", type=int, help="Scholar only; sent as as_ylo")
    cmd.add_argument("--year-to", type=int, help="Scholar only; sent as as_yhi")
    cmd.add_argument("--batch", help="Explicit JSON file: 1..100 request objects, one POST to the selected endpoint")
    cmd.add_argument("--out", required=True)
    cmd = commands.add_parser("exa", help="Optional publication discovery with Exa; preserves results and reported costs")
    cmd.add_argument("query")
    cmd.add_argument("--type", choices=("auto", "lite"), default="auto")
    cmd.add_argument("--limit", type=bounded, default=5)
    cmd.add_argument("--year-from", type=int)
    cmd.add_argument("--year-to", type=int)
    cmd.add_argument("--include-domain", action="append", default=[])
    cmd.add_argument("--exclude-domain", action="append", default=[])
    cmd.add_argument("--text-chars", type=int, default=3000)
    cmd.add_argument("--with-ranks", action="store_true", help="Enrich papers with easyScholar journal ranks when configured")
    cmd.add_argument("--out", required=True)
    cmd = commands.add_parser("epmc", help="Europe PMC search, preprint discovery, and JATS XML / SI bundle fetching")
    cmd.add_argument("query", nargs="?", help="Search query, or DOI/PMID/PMCID for lookup/fetch")
    cmd.add_argument("--id", help="Explicit DOI, PMID, or PMCID (e.g. PMC12710600 or 10.1002/adma.202313513)")
    cmd.add_argument("--limit", type=bounded, default=10, help="Local per-query result cap (1..20)")
    cmd.add_argument("--year-from", type=int)
    cmd.add_argument("--year-to", type=int)
    cmd.add_argument("--sort", choices=("relevance", "cited", "date"), default="relevance")
    cmd.add_argument("--has-suppl", action="store_true", help="Only papers with supplementary files (HAS_SUPPL:y)")
    cmd.add_argument("--open-access", action="store_true", help="Only open access papers (OPEN_ACCESS:y)")
    cmd.add_argument("--has-data", action="store_true", help="Only papers with associated data (HAS_DATA:y)")
    cmd.add_argument("--preprints", action="store_true", help="Only preprints (SRC:PPR)")
    cmd.add_argument("--has-fulltext", action="store_true", help="Only papers with full text in Europe PMC (HAS_FT:y)")
    cmd.add_argument("--fetch", choices=("none", "all", "xml", "suppl"), default="none",
                     help="Fetch JATS XML and/or supplementary ZIP files into output")
    cmd.add_argument("--with-ranks", action="store_true", help="Enrich papers with easyScholar journal ranks when configured")
    cmd.add_argument("--out", required=True)
    cmd = commands.add_parser("rank", help="Query easyScholar journal/conference rankings (SCI IF, JCR, CAS quartile, CCF, warning list)")
    cmd.add_argument("venues", nargs="*", help="Journal or conference names to query (1..20)")
    cmd.add_argument("--run", help="Optional existing run directory or papers.json to enrich with venue_rank")
    cmd.add_argument("--no-cache", action="store_true", help="Bypass local easyScholar rank cache")
    cmd.add_argument("--out", required=True)
    from _ai4scholar import AI4SCHOLAR_MODES, DRAW_ACTIONS, DRAW_MODELS, DRAW_SIZES, VECTORIZE_MODES
    cmd = commands.add_parser("ai4scholar", help="AI4Scholar multi-source academic search, PubMed, Google Scholar/Patents, Nano Draw & Auto-Cite")
    cmd.add_argument("query", nargs="?", help="Search query, paper ID/PMID, drawing prompt, or academic text")
    cmd.add_argument("--mode", choices=AI4SCHOLAR_MODES, default="s2-search")
    cmd.add_argument("--id", help="Explicit paper ID, DOI, PMID, or Google Scholar paper/author ID")
    cmd.add_argument("--ids", action="append", default=[], help="Multiple paper IDs or PMIDs for batch/recommendations")
    cmd.add_argument("--negative-ids", action="append", default=[], help="Negative example paper IDs for s2-recommendations")
    cmd.add_argument("--pool", choices=("recent", "all-cs"), default="recent", help="Recommendation pool for s2-recommendations")
    cmd.add_argument("--limit", type=int, default=10, help="Result limit (1..50)")
    cmd.add_argument("--offset", type=int, default=0, help="Pagination offset")
    cmd.add_argument("--page", type=int, default=1, help="Page number for gs-search / patents")
    cmd.add_argument("--year", help="Semantic Scholar year filter (e.g. 2023, 2020-2025, 2022-)")
    cmd.add_argument("--year-from", type=int)
    cmd.add_argument("--year-to", type=int)
    cmd.add_argument("--min-date", help="PubMed minimum date YYYY/MM/DD")
    cmd.add_argument("--max-date", help="PubMed maximum date YYYY/MM/DD")
    cmd.add_argument("--sort", help="Sort order (e.g. relevance, date, citationCount:desc, new, old)")
    cmd.add_argument("--token", help="Continuation token for s2-bulk")
    cmd.add_argument("--venue", help="Venue filter for s2-snippets")
    cmd.add_argument("--review-only", action="store_true", help="Google Scholar review articles only")
    cmd.add_argument("--sort-by-date", action="store_true", help="Google Scholar sort by date")
    cmd.add_argument("--cites", help="Google Scholar Cited-By cluster ID")
    cmd.add_argument("--language", help="Language filter (e.g. en, zh-CN, ENGLISH, CHINESE)")
    cmd.add_argument("--patent-status", choices=("GRANT", "APPLICATION"), help="Google Patents status filter")
    cmd.add_argument("--patent-type", choices=("PATENT", "DESIGN"), help="Google Patents type filter")
    cmd.add_argument("--country", help="Google Patents country codes (e.g. CN,US,EP,WO,JP)")
    cmd.add_argument("--inventor", help="Google Patents inventor filter")
    cmd.add_argument("--assignee", help="Google Patents assignee / organization filter")
    cmd.add_argument("--before", help="Google Patents before date (e.g. publication:20251231)")
    cmd.add_argument("--after", help="Google Patents after date (e.g. filing:20200101)")
    cmd.add_argument("--draw-action", choices=DRAW_ACTIONS, default="smart", help="Nano Draw action")
    cmd.add_argument("--model", choices=DRAW_MODELS, default="flash", help="Nano Draw model")
    cmd.add_argument("--aspect-ratio", default="16:9", help="Nano Draw aspect ratio (1:1, 16:9, 4:3, 3:2, 3:4, 9:16)")
    cmd.add_argument("--image-size", choices=DRAW_SIZES, default="2K", help="Nano Draw resolution")
    cmd.add_argument("--style-preset", help="Nano Draw style preset (e.g. biorender, nature, schematic)")
    cmd.add_argument("--lang", choices=("zh", "en"), help="Language preference for smart prompt / critique")
    cmd.add_argument("--vectorize-mode", choices=VECTORIZE_MODES, default="standard", help="Vectorize quality mode")
    cmd.add_argument("--image", action="append", default=[], help="Input image URL or local file path for edit/style/compose/critic/vectorize")
    cmd.add_argument("--cite-mode", choices=("auto", "manual"), default="auto", help="Auto-Cite mode")
    cmd.add_argument("--min-citations", type=int, default=10, help="Minimum citations for Auto-Cite")
    cmd.add_argument("--citation-style", default="gbt7714", help="Citation style for Auto-Cite (gbt7714, ieee, apa, nature, acs, etc.)")
    cmd.add_argument("--field", help="Academic field hint for Auto-Cite")
    cmd.add_argument("--year-preference", type=int, help="Preferred year for Auto-Cite")
    cmd.add_argument("--preferred-venues", help="Comma-separated preferred journals for Auto-Cite")
    cmd.add_argument("--exclude-preprints", action="store_true", help="Exclude preprints in Auto-Cite")
    cmd.add_argument("--exclude-conferences", action="store_true", help="Exclude conferences in Auto-Cite")
    cmd.add_argument("--with-ranks", action="store_true", help="Enrich papers with easyScholar journal ranks when configured")
    cmd.add_argument("--out", required=True)
    from _sciverse import (BOOST_LEVELS, EVIDENCE_GROUPS, MATERIAL_GOALS, RELATION_TYPES,
                           SCIVERSE_COLLECTIONS, SCIVERSE_MODES, SEMANTIC_MODES)
    cmd = commands.add_parser("sciverse", help="SciVerse open platform: meta-search, semantic-search (RAG), fulltext content/figures, relations & Paper Schema")
    cmd.add_argument("query", nargs="?", help="Search query, natural-language question, DOI, unique_id, doc_id, or schema_id")
    cmd.add_argument("--mode", choices=SCIVERSE_MODES, default="meta-search")
    cmd.add_argument("--collection", choices=SCIVERSE_COLLECTIONS, default="papers", help="Collection for meta-search / catalog (papers, authors, sources)")
    cmd.add_argument("--id", help="Explicit DOI, unique_id (paper:...), doc_id, or schema_id")
    cmd.add_argument("--doc-id", help="SciVerse 64-char sha256 fulltext doc_id for content / semantic-search")
    cmd.add_argument("--doc-ids", action="append", default=[], help="Hard doc_id scope list for semantic-search")
    cmd.add_argument("--schema-id", help="Paper Schema ID for schema-materials / schema-entities / schema-evidence / schema-citations / schema-in-paper")
    cmd.add_argument("--schema-ids", action="append", default=[], help="Multiple Paper Schema IDs for schema-materials (1..20)")
    cmd.add_argument("--title-contains", help="Substring filter on title (meta-search)")
    cmd.add_argument("--abstract-contains", help="Substring filter on abstract (meta-search)")
    cmd.add_argument("--author", dest="authors", action="append", default=[], help="Author name filter (repeatable)")
    cmd.add_argument("--journal", dest="journals", action="append", default=[], help="Unified journal/venue filter (repeatable)")
    cmd.add_argument("--subject", dest="subjects", action="append", default=[], help="Subject filter (repeatable)")
    cmd.add_argument("--year-from", type=int)
    cmd.add_argument("--year-to", type=int)
    cmd.add_argument("--sort", help="Sort order (cited, date, fwci, influential, references, h_index)")
    cmd.add_argument("--freshness-boost", choices=BOOST_LEVELS, default="NONE", help="Soft recency boost for fuzzy query (NONE, MILD, STRONG)")
    cmd.add_argument("--impact-boost", choices=BOOST_LEVELS, default="NONE", help="Soft citation impact boost for fuzzy query (NONE, MILD, STRONG)")
    cmd.add_argument("--language-affinity", choices=BOOST_LEVELS, default="NONE", help="Soft query-language affinity boost (NONE, MILD, STRONG)")
    cmd.add_argument("--oa-only", action="store_true", help="Only open-access papers (access_is_oa=true)")
    cmd.add_argument("--language", help="Language code filter (e.g. en, zh)")
    cmd.add_argument("--filters", help="Advanced filters JSON (array for meta-search, object for semantic-search / schema-search)")
    cmd.add_argument("--semantic-mode", choices=SEMANTIC_MODES, default="balanced", help="Agentic semantic search mode (fast, balanced, quality)")
    cmd.add_argument("--source-type", dest="source_types", action="append", choices=("pdf", "web"), default=[], help="Source type filter for semantic-search")
    cmd.add_argument("--offset", type=int, default=0, help="Unicode code-point start offset for content mode")
    cmd.add_argument("--chars", type=int, default=6000, help="Max Unicode code points to read in content mode (200..65536)")
    cmd.add_argument("--download-figures", action="store_true", help="Automatically download figures referenced in content Markdown via /resource")
    cmd.add_argument("--file-name", help="Relative figure/table resource path from content Markdown for resource mode")
    cmd.add_argument("--relation", choices=RELATION_TYPES, default="REFERENCES", help="Relation type for relations mode (REFERENCES, CITATIONS, RELATED_WORKS)")
    cmd.add_argument("--sample-values", action="store_true", help="Include enum sample values in catalog mode")
    cmd.add_argument("--field-stats", action="store_true", help="Include field statistics in catalog mode")
    cmd.add_argument("--goal", choices=MATERIAL_GOALS, default="reproduction", help="Research goal for schema-materials (overview, survey, benchmark, method, reproduction)")
    cmd.add_argument("--has-code", action="store_true", help="Only papers with code in schema-search")
    cmd.add_argument("--has-data", action="store_true", help="Only papers with dataset in schema-search")
    cmd.add_argument("--entity-type", dest="entity_types", action="append", default=[], help="Entity type filter for schema-entities")
    cmd.add_argument("--evidence-group", dest="evidence_groups", action="append", choices=EVIDENCE_GROUPS, default=[], help="Evidence group for schema-evidence")
    cmd.add_argument("--direction", choices=("outbound", "inbound"), default="outbound", help="Citation graph direction for schema-citations")
    cmd.add_argument("--depth", type=int, default=1, help="Citation graph expansion depth (1..3)")
    cmd.add_argument("--section-hint", help="Section hint for schema-in-paper")
    cmd.add_argument("--paragraph-id", dest="paragraph_ids", action="append", default=[], help="Paragraph ID for schema-in-paper provenance resolution")
    cmd.add_argument("--marker", dest="markers", action="append", default=[], help="Marker number for schema-in-paper provenance resolution")
    cmd.add_argument("--window", type=int, default=1, help="Context paragraph window for schema-in-paper (0..5)")
    cmd.add_argument("--page", type=int, default=1, help="Page number for meta-search / relations")
    cmd.add_argument("--limit", type=int, default=10, help="Result limit (1..100)")
    cmd.add_argument("--with-ranks", action="store_true", help="Enrich papers with easyScholar journal ranks when configured")
    cmd.add_argument("--out", required=True)
    for name in ("search", "lookup", "related"):
        cmd = commands.add_parser(name)
        cmd.add_argument("query" if name == "search" else "id")
        cmd.add_argument("--sources", type=sources, default=list(PROVIDERS) if name != "related" else list(PROVIDERS[:2]))
        cmd.add_argument("--limit", type=bounded, default=10, help="Per-source candidate budget (1..20); keep all deduplicated results")
        cmd.add_argument("--with-ranks", action="store_true", help="Enrich papers with easyScholar journal ranks when configured")
        cmd.add_argument("--out", required=True)
        if name == "search":
            cmd.add_argument("--year-from", type=int)
            cmd.add_argument("--year-to", type=int)
            cmd.add_argument("--sort", choices=("relevance", "cited", "date"), default="relevance")
        if name == "lookup":
            cmd.add_argument("--title", help="Optional exact normalized title validation; mismatches retained as errors")
        if name == "related":
            cmd.add_argument("--relation", choices=("references", "citations", "recommendations"), default="references")
    cmd = commands.add_parser("author")
    cmd.add_argument("query", nargs="?")
    cmd.add_argument("--provider", choices=PROVIDERS[:2], required=True)
    cmd.add_argument("--author-id")
    cmd.add_argument("--from-paper", help="Seed DOI/stable ID; resolve author IDs from its author list")
    cmd.add_argument("--year-from", type=int, help="Paper years; requires --author-id or --from-paper")
    cmd.add_argument("--year-to", type=int, help="Paper years; requires --author-id or --from-paper")
    cmd.add_argument("--topic", help="Optional topic keyword filter for author works")
    cmd.add_argument("--sort", choices=("cited", "date"), help="Optional sort order for author works (cited or date)")
    cmd.add_argument("--limit", type=bounded, default=10, help="Per-source candidate budget (1..20); keep all deduplicated results")
    cmd.add_argument("--with-ranks", action="store_true", help="Enrich papers with easyScholar journal ranks when configured")
    cmd.add_argument("--out", required=True)
    cmd = commands.add_parser("oa")
    cmd.add_argument("input", help="Normalized run/papers.json or DOI/stable paper ID")
    cmd.add_argument("--sources", type=sources, default=list(PROVIDERS[:2]))
    cmd.add_argument("--limit", type=bounded, default=10, help="Per-source candidate budget (1..20); keep all deduplicated results")
    cmd.add_argument("--unpaywall", choices=("auto", "never", "required"), default="auto")
    cmd.add_argument("--out", required=True)
    cmd = commands.add_parser("merge")
    cmd.add_argument("inputs", nargs="+")
    cmd.add_argument("--zotero", help="Read a JSON export produced by the Zotero host; whitelisted fields only")
    cmd.add_argument("--out", required=True)
    cmd = commands.add_parser("check")
    cmd.add_argument("run")
    cmd.add_argument("--include-metadata", action="store_true", help="Include relative paths, sizes and hashes")
    cmd = commands.add_parser("diff")
    cmd.add_argument("before")
    cmd.add_argument("after")
    cmd.add_argument("--out", required=True)
    return p


def _error(exc, fetched=0):
    result = {"status": "error", "error": str(exc), "http_status": getattr(exc, "status", None),
              "fetched": fetched, "truncated": True}
    if getattr(exc, "kind", None):
        result["reason"] = exc.kind
    return result


def collect(adapter, names, method, *args):
    def run_one(source):
        try:
            found, status = getattr(adapter, method)(source, *args)
            return found, status
        except SourceError as exc:
            partial = getattr(exc, "papers", [])
            status = _error(exc, len(partial))
            if getattr(exc, "pages", None) is not None:
                status["pages"] = exc.pages
            if exc.status == 404 and method == "lookup":
                status.update(status="not_found", truncated=False)
            return partial, status
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            return [], _error(SourceError("Malformed source response: " + str(exc)))

    papers, statuses = [], {}
    parallel = len(names) > 1 and bool(getattr(adapter.client, "allow_parallel", False))
    if parallel:
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=min(len(names), 4)) as pool:
            futures = {source: pool.submit(run_one, source) for source in names}
            for source in names:
                found, status = futures[source].result()
                papers.extend(found)
                statuses[source] = status
    else:
        for source in names:
            found, status = run_one(source)
            papers.extend(found)
            statuses[source] = status
    return papers, statuses


def diff_papers(before, after):
    def stable(p):
        return {(key, v.casefold()) for key, values in p["identifiers"].items() for v in values}
    added, removed, changed, consumed = [], [], [], set()
    for old in before:
        hits = [i for i, new in enumerate(after) if stable(old) & stable(new)]
        if not stable(old):
            hits = [i for i, new in enumerate(after) if (old.get("title"), old.get("year"), old.get("authors")) ==
                    (new.get("title"), new.get("year"), new.get("authors"))]
        if not hits:
            removed.append(old)
            continue
        consumed.update(hits)
        new = after[hits[0]]
        fields = [key for key in sorted(set(old) | set(new)) if key not in ("provenance", "versions") and old.get(key) != new.get(key)]
        if fields:
            changed.append({"identifiers": new["identifiers"], "fields": fields,
                            "before": {k: old.get(k) for k in fields}, "after": {k: new.get(k) for k in fields}})
    added.extend(p for i, p in enumerate(after) if i not in consumed)
    return {"added": added, "removed": removed, "changed": changed,
            "counts": {"added": len(added), "removed": len(removed), "changed": len(changed)}}


def _exec_doctor(client):
    from _sciverse import has_sciverse_token
    env = client.env
    has_env = lambda k: bool(str(env.get(k) or "").strip())
    return {"schema": SCHEMA, "status": "success", "python_supported": sys.version_info >= (3, 10),
            "configuration": {"semantic_scholar_api_key": has_env("S2_API_KEY") or has_env("SEMANTIC_SCHOLAR_API_KEY"),
                              "openalex_api_key": has_env("OPENALEX_API_KEY"),
                              "serper_api_key": has_env("SERPER_API_KEY"),
                              "exa_api_key": has_env("EXA_API_KEY"),
                              "easyscholar_secret_key": bool(re.sub(r"\s+", "", str(env.get("EASYSCHOLAR_SECRET_KEY") or ""))),
                              "ai4scholar_api_key": has_env("AI4SCHOLAR_API_KEY"),
                              "sciverse_api_key": has_sciverse_token(env),
                              "mineru_api_token": has_env("MINERU_API_TOKEN"),
                              "openalex_email": has_env("OPENALEX_EMAIL"),
                              "unpaywall_email": has_env("UNPAYWALL_EMAIL"),
                              "crossref_email": has_env("CROSSREF_EMAIL"),
                              "polite_email": has_env("POLITE_EMAIL"),
                              "europepmc_public_access": True}}, 0


def _validate_and_preload_core_command(args, year_filter):
    command = args.command
    if command == "author" and year_filter and not (args.author_id or args.from_paper):
        raise InputError("Year filters require --author-id or --from-paper")
    if command in ("lookup", "related"):
        parse_id(args.id)
    if command == "author" and args.from_paper:
        parse_id(args.from_paper)
    if command == "search" and not args.query.strip():
        raise InputError("Search query must not be empty")
    if command == "author" and args.from_paper and args.author_id:
        raise InputError("Specify only one of --author-id or --from-paper; the query acts as a name filter")
    if command == "author" and not args.from_paper and bool(args.query) == bool(args.author_id):
        raise InputError("Specify either an author search query or --author-id")
    if command == "author" and not (args.query or args.author_id or args.from_paper):
        raise InputError("Specify an author search query, --author-id, or --from-paper")
    if command == "author" and args.author_id:
        author_id = args.author_id.rstrip("/").rsplit("/", 1)[-1]
        pattern = r"A\d+" if args.provider == "openalex" else r"\d+"
        if not re.fullmatch(pattern, author_id, re.I):
            raise InputError("Author ID does not match the selected provider")
    loaded, local = None, []
    if command == "merge":
        loaded = [load_papers(path) for path in args.inputs]
        local = zotero_records(args.zotero) if args.zotero else []
    elif command == "diff":
        loaded = (load_papers(args.before), load_papers(args.after))
    elif command == "oa":
        if Path(args.input).exists():
            loaded = load_papers(args.input)
        else:
            parse_id(args.input)
    return loaded, local


def _exec_search_lookup_related(args, adapter, year_from, year_to):
    command = args.command
    search_sort = getattr(args, "sort", "relevance") or "relevance"
    params = (
        [args.query, args.limit, year_from, year_to, search_sort]
        if command == "search" and search_sort != "relevance"
        else [args.query, args.limit, year_from, year_to]
        if command == "search"
        else [args.id]
        if command == "lookup"
        else [args.id, args.relation, args.limit]
    )
    papers, statuses = collect(adapter, args.sources, command, *params)
    query = {"text": args.query} if command == "search" else {"id": args.id}
    query.update(limit=args.limit, sources=args.sources)
    if command == "search":
        query["sort"] = search_sort
    if command == "search" and "crossref" in args.sources:
        query["source_query_strategy"] = {"crossref": "title_only"}
        statuses["crossref"]["query_strategy"] = "title_only"
    if command == "related":
        query["relation"] = args.relation
        for paper in papers:
            direction = {"references": "seed_to_result", "citations": "result_to_seed",
                         "recommendations": "similarity_not_citation"}[args.relation]
            paper["relations"].append({"type": args.relation, "seed": args.id, "direction": direction})
    if command == "lookup" and args.title:
        title_key = lambda value: re.sub(r"[^\w]", "", value.casefold())
        query["expected_title"] = args.title
        for paper in papers:
            if title_key(paper["title"]) != title_key(args.title):
                for provenance in paper["provenance"]:
                    statuses[provenance["provider"]].update(status="error", error="Exact DOI matched but expected title differs",
                                                          title_verified=False)
            else:
                for provenance in paper["provenance"]:
                    statuses[provenance["provider"]]["title_verified"] = True
    return query, papers, statuses


def _exec_author_command(args, adapter, year_from, year_to, extra):
    author_topic = (getattr(args, "topic", None) or "").strip() or None
    author_sort = getattr(args, "sort", None) or None
    query = {"text": args.query, "author_id": args.author_id, "provider": args.provider, "limit": args.limit}
    if author_topic:
        query["topic"] = author_topic
    if author_sort:
        query["sort"] = author_sort
    extra["author_candidates"] = []
    extra["author_mode"] = "papers" if args.author_id else "candidates"
    papers, statuses = [], {}
    if args.from_paper:
        # Resolve stable author IDs from the seed paper's author list instead of name search,
        # which avoids homonym collisions in common-name or transliterated-name cases.
        seeds = []
        for provider in dict.fromkeys([args.provider] + list(PROVIDERS[:2])):
            try:
                found, seed_status = adapter.lookup(provider, args.from_paper)
                seeds.extend(found)
                statuses["paper:" + provider] = seed_status
                if found:
                    statuses["paper:" + provider]["author_mode"] = "paper_authors"
                    selected_namespace = "semantic_scholar" if args.provider == "semantic-scholar" else args.provider
                    if any(a.get("identifiers", {}).get(selected_namespace)
                           for paper in found for a in paper.get("authors", [])):
                        break
            except SourceError as exc:
                statuses["paper:" + provider] = _error(exc)
            except (ValueError, TypeError, KeyError, AttributeError) as exc:
                statuses["paper:" + provider] = _error(SourceError("Malformed seed response: " + str(exc)))
        seed_authors = [author for paper in deduplicate(seeds) for author in paper.get("authors", [])]
        wanted = (args.query or "").strip().casefold()
        matched = ([a for a in seed_authors if a.get("name", "").strip().casefold() == wanted]
                   or [a for a in seed_authors if wanted and wanted in a.get("name", "").casefold()])
        # Identifier namespaces use underscores (semantic_scholar) while providers use hyphens.
        namespace = {"openalex": "openalex", "semantic-scholar": "semantic_scholar"}

        def as_candidates(authors):
            return [{"provider": provider, "author_id": value, "name": author.get("name"),
                     "identifiers": author.get("identifiers", {}),
                     "affiliations": author.get("affiliations", []),
                     "from_paper": args.from_paper}
                    for author in authors
                    for provider, key in namespace.items()
                    for value in (author.get("identifiers") or {}).get(key, [])]
        extra["author_candidates"] = as_candidates(matched or seed_authors)
        extra["author_mode"] = "paper_authors"
        ids_for = unique([c["author_id"] for c in as_candidates(matched) if c["provider"] == args.provider])
        query["from_paper"] = args.from_paper
        if not seeds:
            statuses[args.provider] = _error(SourceError("Seed paper could not be resolved; author identity is unknown"))
            extra["author_mode"] = "unresolved"
        elif wanted and not matched:
            statuses[args.provider] = {"status": "not_found", "fetched": 0, "pages": 1, "truncated": False,
                                       "error": "Author name is not in the seed paper author list",
                                       "author_mode": "no_match", "from_paper": args.from_paper}
        elif not wanted or len(ids_for) > 1:
            mode = "ambiguous" if wanted else "paper_authors"
            extra["author_mode"] = mode
            statuses[args.provider] = {"status": "ok", "fetched": 0, "pages": 1, "truncated": False,
                                       "author_mode": mode, "from_paper": args.from_paper}
        elif len(ids_for) == 1:
            extra["author_mode"] = "papers"
            query["author_id"] = args.author_id = ids_for[0]
        else:
            statuses[args.provider] = _error(SourceError("Seed authors have no ID for the selected provider"))
            extra["author_mode"] = "unresolved"
    if not (args.from_paper and not args.author_id):
        try:
            if author_topic or author_sort:
                papers, status, candidates = adapter.authors(
                    args.provider, args.query, args.author_id, args.limit, year_from, year_to, author_topic, author_sort
                )
            else:
                papers, status, candidates = adapter.authors(
                    args.provider, args.query, args.author_id, args.limit, year_from, year_to
                )
            statuses[args.provider] = status
            if not args.from_paper:
                extra["author_candidates"] = candidates
            elif not candidates:
                status["author_mode"] = "papers"
                status["from_paper"] = args.from_paper
                if isinstance(status.get("total"), int):
                    for cand in extra.get("author_candidates") or []:
                        if cand.get("provider") == args.provider and cand.get("author_id") == args.author_id:
                            cand["paper_count"] = status["total"]
                            cand["works_count"] = status["total"]
        except SourceError as exc:
            papers = getattr(exc, "papers", [])
            statuses[args.provider] = _error(exc, len(papers))
            if getattr(exc, "pages", None) is not None:
                statuses[args.provider]["pages"] = exc.pages
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            statuses[args.provider] = _error(SourceError("Malformed source response: " + str(exc)))
    return query, papers, statuses


def _exec_oa_command(args, client, adapter, loaded, extra):
    query = {"input": Path(args.input).name if loaded is not None else args.input,
             "limit": args.limit, "unpaywall": args.unpaywall}
    extra.update(downloaded=False, action="resolve_only")
    statuses = {}
    if loaded is not None:
        papers = loaded[:args.limit]
        statuses["input"] = {"status": "ok", "fetched": len(papers), "total": len(loaded), "truncated": len(loaded) > len(papers)}
    else:
        papers, statuses = collect(adapter, args.sources, "lookup", args.input)
    if args.unpaywall != "never":
        if client.contact_email("unpaywall"):
            doi_tasks = []
            for p_idx, paper in enumerate(papers):
                for identifier in paper["identifiers"].get("doi", []):
                    doi_tasks.append((p_idx, identifier))

            def fetch_one_upw(identifier):
                try:
                    return adapter.unpaywall(identifier), None
                except SourceError as exc:
                    return None, _error(exc)
                except (ValueError, TypeError, KeyError, AttributeError) as exc:
                    return None, _error(SourceError("Malformed Unpaywall response: " + str(exc)))

            unique_dois = list(dict.fromkeys(identifier for _, identifier in doi_tasks))
            upw_results = {}
            if len(unique_dois) > 1 and bool(getattr(client, "allow_parallel", False)):
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(max_workers=min(len(unique_dois), 6)) as pool:
                    futures = {d: pool.submit(fetch_one_upw, d) for d in unique_dois}
                    for d in unique_dois:
                        upw_results[d] = futures[d].result()
            else:
                for d in unique_dois:
                    upw_results[d] = fetch_one_upw(d)

            for p_idx, identifier in doi_tasks:
                name = "unpaywall:" + identifier
                locations, err_status = upw_results[identifier]
                if err_status is not None:
                    statuses[name] = err_status
                else:
                    papers[p_idx]["oa_locations"] = unique(papers[p_idx].get("oa_locations", []) + locations)
                    statuses[name] = {"status": "ok", "fetched": len(locations), "truncated": False}
        elif args.unpaywall == "required":
            statuses["unpaywall"] = _error(SourceError("UNPAYWALL_EMAIL or a fallback contact email is not configured"))
        else:
            statuses["unpaywall"] = {"status": "skipped", "reason": "UNPAYWALL_EMAIL or a fallback contact email is not configured"}
    return query, papers, statuses


def _exec_merge_command(args, loaded, local, extra):
    papers = deduplicate([p for group in loaded for p in group])
    # Local exports annotate matches only; unrelated private records do not enter the result.
    for local_paper in local:
        for index, paper in enumerate(papers):
            combined = deduplicate([paper, local_paper])
            if len(combined) == 1:
                papers[index]["local_matches"] = unique(paper.get("local_matches", []) + local_paper["local_matches"])
    query = {"inputs": [Path(path).name for path in args.inputs], "zotero_export": bool(args.zotero)}
    statuses = {"input": {"status": "ok", "fetched": sum(map(len, loaded)), "truncated": False}}
    extra["local_match_count"] = sum(bool(p.get("local_matches")) for p in papers)
    return query, papers, statuses


def execute(args, client):
    redactor, adapter = client.redactor, Providers(client)
    if args.command == "doctor":
        return _exec_doctor(client)
    if args.command == "check":
        result = check_bundle(args.run, args.include_metadata)
        return result, 4 if result["status"] == "failed" else 0
    if args.command == "serper":
        return execute_serper(args, client)
    if args.command == "exa":
        from _exa import execute as execute_exa
        return execute_exa(args, client)
    if args.command == "epmc":
        from _epmc import execute as execute_epmc
        return execute_epmc(args, client)
    if args.command == "rank":
        from _easyscholar import execute as execute_rank
        return execute_rank(args, client)
    if args.command == "ai4scholar":
        from _ai4scholar import execute as execute_ai4scholar
        return execute_ai4scholar(args, client)
    if args.command == "sciverse":
        from _sciverse import execute as execute_sciverse
        return execute_sciverse(args, client)
    # Input errors are diagnosed before reserving a directory or issuing a request.
    command = args.command
    year_from, year_to = paper_years(args)
    year_filter = year_from is not None or year_to is not None
    loaded, local = _validate_and_preload_core_command(args, year_filter)
    out = prepare_out(args.out)
    raw_start = len(client.raw)
    papers, statuses, extra = [], {}, {}
    if command in ("search", "lookup", "related"):
        query, papers, statuses = _exec_search_lookup_related(args, adapter, year_from, year_to)
    elif command == "author":
        query, papers, statuses = _exec_author_command(args, adapter, year_from, year_to, extra)
    elif command == "oa":
        query, papers, statuses = _exec_oa_command(args, client, adapter, loaded, extra)
    elif command == "merge":
        query, papers, statuses = _exec_merge_command(args, loaded, local, extra)
    elif command == "diff":
        before, papers = loaded
        query = {"before": Path(args.before).name, "after": Path(args.after).name}
        extra["diff"] = diff_papers(before, papers)
        statuses["input"] = {"status": "ok", "fetched": len(papers), "truncated": False}
    input_count = len(papers)
    if year_filter:
        query.update(year_from=year_from, year_to=year_to)
        unknown = sum(p.get("year") is None for p in papers)
        filtered = [p for p in papers if p.get("year") is None or (
            (year_from is None or p["year"] >= year_from) and (year_to is None or p["year"] <= year_to))]
        extra["year_filter"] = {"year_from": year_from, "year_to": year_to,
            "unknown_year_count": unknown, "locally_removed": len(papers) - len(filtered),
            "unknown_year_policy": "keep_returned_unknown; provider-side filters may omit undated records",
            "mode": "provider_and_local"}
        papers = filtered
    papers = deduplicate(papers)
    if getattr(args, "with_ranks", False) and papers:
        from _easyscholar import enrich_papers_with_ranks
        enrich_papers_with_ranks(client, papers, max_lookups=15)
    limit = getattr(args, "limit", None)
    extra["result_truncated"] = any(s.get("truncated") is True for s in statuses.values())
    extra["pre_dedup_count"] = input_count
    extra["post_dedup_count"] = len(papers)
    extra["global_dropped_count"] = 0
    extra["limit_scope"] = "per_source_candidate_budget" if limit else "all_input_records"
    extra["ordering"] = "source_order_then_provider_order; no_cross_provider_reranking"
    result = write_bundle(out, command, query, papers, redactor.clean(statuses), client.raw[raw_start:], redactor, extra)
    return result, RUN_EXIT_CODES[result["status"]]


def main(argv=None, client=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    client = client or Client()
    try:
        args = parser().parse_args(argv)
        result, code = execute(args, client)
    except InputError as exc:
        result, code = {"schema": SCHEMA, "status": "failed", "error": {"kind": "input", "message": str(exc)}}, 2
    except (OSError, ValueError, TypeError, KeyError, AttributeError, zipfile.BadZipFile) as exc:
        result, code = {"schema": SCHEMA, "status": "failed", "error": {"kind": "runtime", "message": str(exc)}}, 3
    print(dumps(client.redactor.clean(result)))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
