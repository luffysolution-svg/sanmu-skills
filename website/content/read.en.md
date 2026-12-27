# Read figures against the paper and its supplement

Give the assistant the paper and its supplementary information (SI). Locate the figure, caption and methods before comparing findings. If the client can read the source directly, sanmu-paper-reader can start without converting the entire paper.

## Ask about one figure {#figure}

> Use sanmu-paper-reader to explain Figure 4 panel by panel. Identify axes, units, controls and conditions. Check sample preparation and measurement methods in the SI. Cite the file, page and figure for each claim. Leave unreported conditions blank.

Match the title, authors or DOI across the files first. Distinguish PDF page numbers from printed page labels. An abstract alone cannot establish values in a plot.

## Write a verifiable note {#evidence}

Use the following outline as a template. Replace the placeholders with evidence from your own files.

- **Observation** — Main text, page [number], Figure 4b. Describe the visible change and its units.
- **Conditions** — SI, page [number], Table S2. Record sample mass, light source, duration, normalization and uncertainty.
- **Authors’ interpretation** — Give the proposed explanation and its location in the text.
- **Open questions** — Identify which mechanisms remain speculative and what control would distinguish them.

For example, a rate per gram of catalyst cannot be ranked against a rate per reactor without the catalyst mass.

## Locate evidence in a long supplement {#si}

Run the optional script from the `sanmu-paper-reader` folder. PDF text search requires PyMuPDF. The example looks for a sacrificial agent and a light source in photocatalysis. Substitute your own terms.

```sh
python scripts/si_probe.py "paper-SI.pdf" --search "TEOA,xenon" --json
```

If no result appears, check abbreviations, line breaks and scanned pages. The [local conversion guide](https://luffysolution-svg.github.io/sanmu-skills/en/convert/) explains how to check the text layer. In the workbench, keep the reading summary separate from your own annotations.
