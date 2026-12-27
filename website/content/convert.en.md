# Convert PDFs and PPTX slides to Markdown locally

Use sanmu-doc2md to extract text PDFs and PowerPoint slides on your computer without a cloud OCR token. If copying text yields nothing or produces unreadable characters, inspect the page before choosing OCR.

## Choose a conversion path {#route}

- **Text PDF** — In the conversion tab, select a local file and local extraction. Check the first page, a page with an equation and the last page.
- **PPTX** — Extract text and images in slide order. Compare the slide count and check the reading order on slides with columns.
- **Existing MinerU output** — Reuse the raw result directory, keeping relative paths to images and parser files intact.
- **Scans** — Confirm permission before uploading. MinerU cloud OCR sends files to the service, requires a token and may use paid credits. Keep restricted documents local.

## Use the standalone skill {#commands}

From the `sanmu-doc2md` folder, install dependencies in a Python 3.10+ virtual environment. Supply your input path and a new output directory. Installing dependencies requires a connection. Extraction can then run offline.

```sh
python -m pip install -r requirements.txt
python scripts/extract_local.py "paper.pdf" --out "notes/paper" --agent-index
```

For slides, use this conversion command instead.

```sh
python scripts/extract_local.py "lecture.pptx" --out "notes/lecture"
```

Full paper validation also needs Node.js and KaTeX. Check `python scripts/doctor.py` and the [setup guide](https://github.com/luffysolution-svg/sanmu-skills/blob/main/skills/sanmu-doc2md/references/setup.md).

## Verify the output {#verify}

Open the Markdown and check headings, page mappings and image links. Compare superscripts, minus signs, units and tables spanning pages with the original. A renderable equation can still contain a transcription error.

> Process paper.pdf locally. Check the text layer first and write to a new directory. Do not upload it. List unreadable pages, missing images and equations that need a manual check.

Keep the paper and its supplement separate until you confirm that their identifiers match. Then [check the figures against the supplement](https://luffysolution-svg.github.io/sanmu-skills/en/read/).
