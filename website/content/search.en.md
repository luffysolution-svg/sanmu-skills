# Find a paper by DOI and follow its citations

Look up the DOI, confirm the title and open the citation controls in Sanmu. References point to earlier work cited by the authors. Citing papers show how later researchers used the paper.

## Try a real DOI {#doi}

Choose identifier search and paste the DOI below. The expected title is [Scaling deep learning for materials discovery](https://doi.org/10.1038/s41586-023-06735-9), published in 2023. Compare the result with the [Crossref record](https://api.crossref.org/works/10.1038/s41586-023-06735-9).

```text
10.1038/s41586-023-06735-9
```

For a topic search, narrow the years and limit results per source. Start with Crossref for metadata. Some sources need keys. A timeout or rate limit leaves a gap in coverage. Record it separately from an empty result.

## Trace a research question {#network}

1. Open the abstract, then the citation and author controls. Follow references to identify the origins of a method.
2. Return to the seed paper and follow citing papers. Check whether each study validates, compares or challenges the finding. Citation alone does not imply support.
3. Use search history branches to retrace your steps. The graph shows relationships and the timeline shows publication order. Switching views retains the same set of papers.

![Citation network in the Chinese interface with simulated records](https://luffysolution-svg.github.io/sanmu-skills/media/network.png)

## Ask your assistant {#prompt}

> Use sanmu-paper-search to look up DOI 10.1038/s41586-023-06735-9. Select three references and three citing papers separately. Include sources, retrieval date, DOIs and selection criteria. Flag abstract-only evidence. Skip downloads.

With the standalone skill, run this command from the `sanmu-paper-search` folder using Python 3.10+ and an internet connection. Use a fresh output path for each run.

```sh
python scripts/paper_search.py lookup 10.1038/s41586-023-06735-9 --out work/seed
```

## Why do citation counts differ? {#coverage}

Coverage, edition matching and indexing dates differ by provider. Record the source and date. Deduplicate by DOI or check title, authors and year together. Check the publisher for corrections or retractions before [exporting to Zotero](https://luffysolution-svg.github.io/sanmu-skills/en/zotero/).
