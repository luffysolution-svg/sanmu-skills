<div align="center">

# sanmu-skills

**Sanmu's Agent Skills collection for research**

Document conversion · paper reading · literature search: working methods from day-to-day research, packaged as installable, reusable skills.

[![Release](https://img.shields.io/github/v/release/luffysolution-svg/sanmu-skills?label=release)](https://github.com/luffysolution-svg/sanmu-skills/releases/latest)
[![Tests](https://github.com/luffysolution-svg/sanmu-skills/actions/workflows/tests.yml/badge.svg)](https://github.com/luffysolution-svg/sanmu-skills/actions/workflows/tests.yml)
[![Agent Skills](https://img.shields.io/badge/Agent%20Skills-standard-orange.svg)](https://agentskills.io)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[简体中文](README.md) · **English**

[Skills](#skills) · [Visual Tour](#visual-tour) · [Installation](#installation) · [Usage](#usage) · [Contributing](#contributing)

</div>

## Skills

| Skill | In one sentence | Typical requests |
| --- | --- | --- |
| [**sanmu-doc2md**](skills/sanmu-doc2md/README.en.md) | Turns papers, textbooks and slides into a Markdown knowledge base that keeps formulas, high-resolution figures and source page numbers | "Convert this scanned textbook to Markdown, one file per chapter" "Turn this paper into an Obsidian note without breaking the formulas" |
| [**sanmu-paper-reader**](skills/sanmu-paper-reader/README.en.md) | Reads papers and SI closely; every conclusion can be traced back to its location in the source and its experimental conditions | "Read this paper closely and explain Fig. 4" "Can the hydrogen evolution performance of these three papers be compared directly?" |
| [**sanmu-paper-search**](skills/sanmu-paper-search/README.en.md) | Finds literature from a topic, paper or author, and records honestly where it searched and what it missed | "Find papers on FLP photothermal hydrogen evolution" "Has this paper been retracted?" "Download the original figures from its SI" |

The three skills can be used separately or chained: **search** → get the PDF / SI → **convert** → **read**. If one of them is not installed, the other two still work.

### sanmu-doc2md

- **Route by document type**: textbooks are split by chapter, slides are organized by lecture, and papers become standalone notes with two-way links to their SI.
- **Formulas and figures stay intact**: every formula goes through a KaTeX preflight check; figures are taken from the source file's original images first, and fragmented multi-panel figures can be recropped from the source.
- **Errors can be traced back**: original page numbers are kept, and every correction is written to a repairs file with a guard on the original value; the raw OCR output is left untouched.
- **Zotero integration**: syncs metadata, reading notes and PDF annotations; writes go through the official MCP and are read back to confirm.

### sanmu-paper-reader

- **Five scenarios**: single-paper close reading, cross-paper comparison, interdisciplinary transfer, cross-topic organization, and knowledge-base questions.
- **Traceable evidence**: each claim records its source location, units and operating conditions; the authors' conclusions, your interpretation and hypotheses still to be tested are written separately.
- **Materials and chemistry checks**: synthesis and characterization, catalysis and electrochemistry, DFT, spectroscopy and mechanisms, performance comparison, selected according to what the paper actually contains.
- **Optional extras**: figure-text alignment, Mermaid mechanism diagrams, draft SOPs for reproduction preparation, benchmark tables, targeted SI search.

### sanmu-paper-search

- **Multi-source search**: OpenAlex, Semantic Scholar and Crossref, with optional SciVerse (structured metadata, full-text semantic RAG and citation relations), AI4Scholar (S2, Google Scholar, patents and PubMed), Serper and Exa semantic search.
- **Venue ranks and research tools**: easyScholar journal ranks, impact factors, CCF and warning labels; SciVerse Paper Schema structured analysis and reproduction material packs; AI4Scholar scientific drawing, vectorization and automatic citations.
- **Citation expansion and author disambiguation**: references, citing papers and similar papers are recorded separately; authors with the same name are pinned with stable IDs and topic filters.
- **Full text, excerpts and SI**: Europe PMC provides JATS full text and supplementary original-figure bundles without a key and checks retractions and errata; SciVerse reads original Markdown slices by Unicode code-point offset and downloads high-resolution figures.
- **Honest reporting**: success, zero results, truncation and failure are recorded separately; "nothing found" is never reported as "does not exist".

## Visual Tour

The reading queue and article sit side by side on desktop. On a narrow screen, select a title to read it and return to the same result. [Search history tree](https://github.com/luffysolution-svg/sanmu-skills/raw/main/docs/development/workbench/reader/path-685.png) · [Settings](https://github.com/luffysolution-svg/sanmu-skills/raw/main/docs/development/workbench/reader/settings-390.png) · [More examples and test conditions](https://github.com/luffysolution-svg/sanmu-skills/tree/main/docs/development/workbench)

![Reader with synthetic research data](https://github.com/luffysolution-svg/sanmu-skills/raw/main/docs/development/workbench/reader/read-1440.png)

## Installation

The complete plugin includes three skills, a CLI and 24 MCP tools. ZCode and DeepSeek Harness embed the workbench. Terminal hosts can launch it in a browser. Use Node.js ≥22.20 and Python ≥3.10. Git installs also need Git. [Download a release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest).

### Installation channels

| Channel | How to install | Contents |
| --- | --- | --- |
| **npm / npx skills** (general) | Global install (`npm i -g skills`) or run directly via `npx skills add luffysolution-svg/sanmu-skills` | Three skills, can be selected individually |
| **Claude Code** | Repository marketplace, see below | Three skills + CLI + MCP + browser workbench |
| **Codex** | Repository marketplace, see below | Three skills + CLI + MCP + browser workbench |
| **Pi ≥1.4** | `pi install git:github.com/luffysolution-svg/sanmu-skills` | Three skills + CLI + native MCP + browser workbench |
| **DeepSeek Harness** | Add `sanmu-skills` from npm (or mainland China npmmirror); GitHub / TGZ also supported | Three skills + CLI + MCP + complete embedded workbench |
| **ZCode** | Plugin marketplace or Release plugin bundle, see below | Collection plugin / side-panel search plugin |
| **Tencent SkillHub** | [doc2md](https://skillhub.cn/skills/sanmu-doc2md) · [reader](https://skillhub.cn/skills/sanmu-paper-reader) · [search](https://skillhub.cn/skills/sanmu-paper-search) | Individual skills |
| **WorkBuddy** | Search for "三木" in the client under 专家·技能·连接器 → 技能 (Experts · Skills · Connectors → Skills) | Individual skills |
| **skills.sh / SkillsMP** | [Collection page](https://skills.sh/luffysolution-svg/sanmu-skills); install with the npx command | Three skills |
| **GitHub Release** | [Download ZIP](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) | Collection package and per-platform packages |

Pick one method to avoid duplicate skills. The complete plugin prepares Python dependencies and KaTeX in a private data directory on first document conversion; `node "<installed-root>/scripts/sanmu.mjs" setup` prepares them in advance, and `doctor` only checks status. `npx skills add` installs standalone skills and their scripts; it does not register the complete MCP/workbench. API keys, a MinerU token for cloud OCR, and Zotero 8+ write authorization still come from each user. A repository marketplace or Git package is independent of inclusion in an official directory.

### Skills only

Choose the skills needed for your host, or copy individual directories from `skills/`. Install dependencies according to each skill's README. Avoid installing the same skills twice.

```sh
npx skills add luffysolution-svg/sanmu-skills --skill sanmu-doc2md sanmu-paper-reader sanmu-paper-search
```

### Claude Code

```bash
claude plugin marketplace add luffysolution-svg/sanmu-skills
claude plugin install sanmu-skills@sanmu-skills
```

You can also do it in one step inside a session: `/plugin install sanmu-skills --marketplace luffysolution-svg/sanmu-skills`

### Codex

```bash
codex plugin marketplace add luffysolution-svg/sanmu-skills
codex plugin add sanmu-skills@sanmu-skills
```

Requires a recent Codex CLI that supports `plugin marketplace`. Start a new session after installation; you can manage plugins under `/plugins`.

### Pi

```bash
pi install git:github.com/luffysolution-svg/sanmu-skills
```

Pi ≥1.4 uses its native `registerMcpServer` API. No third-party MCP bridge is required.

### DeepSeek Harness (DSH)

Verified on **DSH 0.2.1-rc.3, 0.2.2-rc.5, 0.3.0-rc.5, and 0.4.0-rc.1**; see `engines.dsh` in [package.json](package.json) (supporting `0.4.x`) and [the runtime matrix](https://github.com/luffysolution-svg/sanmu-skills/blob/main/docs/development/DSH.md) for tested builds. Supports non-destructive composer draft insertion, offline Markdown/MathML/table/image preview, and folder reveal. Leave the older `dsh-plugin-sanmu-sidebar` disabled.

#### Desktop installation

In **Plugins → Add Plugin**, enter the npm package name (recommended; users in mainland China can choose the China mirror `registry.npmmirror.com` in the source selector):

```text
sanmu-skills
```

If a release is less than 24 hours old and skipped by pnpm's release-age guard, approve it in the prompt or pin the version explicitly (for example `sanmu-skills@1.12.1`).

Alternatives: enter the GitHub identifier or the full TGZ URL from [GitHub Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest):

```text
github:luffysolution-svg/sanmu-skills
https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz
```

Confirm installation and enable `sanmu-skills` to open the complete workbench directly from the conversation header or right sidebar. Manage the reserved `desktop` profile through this UI; the ordinary `dsh` CLI does not manage that profile. For an existing profile with another name, use:

```bash
# Install from npm / mirror (recommended)
dsh plugin --profile <existing-non-desktop-profile> add sanmu-skills
# Alternative: via GitHub specifier
dsh plugin --profile <existing-non-desktop-profile> add github:luffysolution-svg/sanmu-skills
```

### ZCode

Use **Plugin Marketplace → Add → Add Plugin Marketplace** in ZCode Desktop. Add this repository, or extract `sanmu-paper-search-zcode-plugin-<version>.zip` from [GitHub Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) and add a local marketplace for the extracted plugin. The ZCode artifact also includes all three complete skills. Ordinary Desktop users do not need a global `zcode` CLI.

### Complete-package runtime and UI

`SANMU_DATA_DIR` selects private storage, `SANMU_PYTHON` selects a Python executable, and `SANMU_NO_AUTO_SETUP=1` disables automatic dependency installation. When primary PyPI or npm registries fail or time out, `setup` automatically falls back to HTTPS China mirrors (Tsinghua/Aliyun PyPI and `registry.npmmirror.com`); set `SANMU_PIP_INDEX_URL` / `SANMU_NPM_REGISTRY` for custom or intranet mirrors, or `SANMU_DISABLE_MIRROR_FALLBACK=1` to disable fallback. Use MCP `open_panel` or `node "<installed-root>/scripts/sanmu.mjs" panel` for the workbench. Terminal hosts keep the existing search, graph, basket, history and conversion UI in the browser; reading handoffs are copied back to the AI conversation. Saved API settings also apply to CLI `search`, `fetch-pdf`, `doc2md`, and `reader`. The portable `zotero_library` tool supports readback-verified metadata and note synchronization without a separate Zotero plugin. Full Pi/DSH tarballs are built at `npm/sanmu-skills-<version>.tgz` and published to npm via GitHub Actions OIDC with SLSA provenance.

When starting from a local checkout, run `node scripts/sanmu.mjs doctor` at the package root. This only checks the environment. Use `setup` to prepare private dependencies.

## Usage

After installation, describe the task in plain language and the assistant picks the matching skill:

> Turn this scanned textbook into a Markdown knowledge base, organized by chapter, keeping formulas and high-resolution figures, and run the full validation.

> Read this photocatalysis paper closely, explain Fig. 4 and Fig. 5, and separate experimental observations from mechanistic inferences.

> Starting from the MatterGen paper, find its references, citing papers and similar studies separately, and check which ones are already in my Zotero.

Each skill's guide covers its runtime environment, commands and scope.

## Contributing

See [development and tests](https://github.com/luffysolution-svg/sanmu-skills/blob/main/AGENTS.md), [workbench design](https://github.com/luffysolution-svg/sanmu-skills/blob/main/DESIGN.md) and [distribution](https://github.com/luffysolution-svg/sanmu-skills/blob/main/distribution/README.en.md).

## License

[MIT](LICENSE)
