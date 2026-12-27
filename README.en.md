# Sanmu Research Workbench · 三木科研工作台

[![Release](https://img.shields.io/github/v/release/luffysolution-svg/sanmu-skills?label=release)](https://github.com/luffysolution-svg/sanmu-skills/releases/latest)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[简体中文](https://github.com/luffysolution-svg/sanmu-skills/blob/main/README.md) · [Documentation](https://luffysolution-svg.github.io/sanmu-skills/en/) · [Installation](#installation) · [Tour](#tour) · [Changes](https://github.com/luffysolution-svg/sanmu-skills/releases) · [Community](#community)

**Sanmu Research Workbench (`sanmu-skills`)** lets you find papers, trace citations, convert PDFs and PowerPoint slides to Markdown, and check figures against the paper and its supplementary information (SI). Use it in DeepSeek Harness, Codex or Claude Code. The plugin includes three Agent Skills, 24 MCP tools and Zotero integration. Each skill also works on its own.

**Start in DeepSeek Harness** by opening **Plugins → Add Plugin**. Enter `sanmu-skills`, enable it and open Sanmu Paper Search from the right sidebar in a conversation. Try this request.

> Find three papers on photocatalytic hydrogen evolution using sources that work without keys. Give the DOI, a reason to read each paper and any open full text. Leave downloads and Zotero unchanged.

[Trace a DOI](https://luffysolution-svg.github.io/sanmu-skills/en/search/) · [Convert a PDF locally](https://luffysolution-svg.github.io/sanmu-skills/en/convert/) · [Check a figure against the SI](https://luffysolution-svg.github.io/sanmu-skills/en/read/) · [Use Zotero](https://luffysolution-svg.github.io/sanmu-skills/en/zotero/) · [Setup and troubleshooting](https://luffysolution-svg.github.io/sanmu-skills/en/install/)

## Tour

Follow a query into the reader, open the references, retrace the search path and switch from the citation network to the timeline. The recording uses the actual workbench with synthetic data and Chinese labels. [Open the animation](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/tour.gif)

<details>
<summary>Watch the search and citation tour · GIF · 3 MB</summary>

![Watch the search and citation tour](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/tour.gif)

</details>

<details>
<summary>View seven screenshots</summary>

| 1. Choose sources and years | 2. Filter results |
| --- | --- |
| ![Choose sources and years](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/search.png) | ![Filter results](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/results.png) |

| 3. Open the paper | 4. Retrace the citation path |
| --- | --- |
| ![Open the paper](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/read.png) | ![Retrace the citation path](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/path.png) |

| 5. Explore connections | 6. Switch to the timeline |
| --- | --- |
| ![Explore connections](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/network.png) | ![Switch to the timeline](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/timeline.png) |

Reading queue in dark mode

![Reading queue in dark mode](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/desktop.png)

</details>

## Choose a skill

| Starting point | Example request | Guide |
| --- | --- | --- |
| Topic, author or DOI | Separate references, citing papers and related work. Check for corrections and retractions. | [sanmu-paper-search](https://github.com/luffysolution-svg/sanmu-skills/blob/main/skills/sanmu-paper-search/README.en.md) |
| PDF, scanned book or slides | Convert this paper and its SI to Markdown with page references and figures. Try local extraction first. | [sanmu-doc2md](https://github.com/luffysolution-svg/sanmu-skills/blob/main/skills/sanmu-doc2md/README.en.md) |
| Papers, notes or results | Explain Fig. 4 and compare the experimental conditions. Flag any incompatible measurements. | [sanmu-paper-reader](https://github.com/luffysolution-svg/sanmu-skills/blob/main/skills/sanmu-paper-reader/README.en.md) |

## Installation

The full plugin includes all three skills, a CLI, 24 MCP tools and a workbench. Choose one installation per host. Standalone execution requires Node.js ≥ 22.20 and Python ≥ 3.10. Git installs also require Git.

| Host | Install | Open |
| --- | --- | --- |
| DeepSeek Harness | Add `sanmu-skills` by name or paste the [latest TGZ URL](https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz) | Conversation header or right sidebar |
| Claude Code | `claude plugin install sanmu-skills --marketplace luffysolution-svg/sanmu-skills` | Ask for `open_panel` and follow the local link |
| Codex | Use the commands below with a recent CLI | Start a new session and request `open_panel` |
| Pi ≥ 1.4 | `pi install npm:sanmu-skills` | Request `open_panel` |
| Browser / CLI | `npx --yes sanmu-skills panel` | Local browser |

```sh
codex plugin marketplace add luffysolution-svg/sanmu-skills
codex plugin add sanmu-skills@sanmu-skills
```

Manage the DSH `desktop` profile through the desktop app. Keep `dsh-plugin-sanmu-sidebar` disabled. If the installer skips a recent release, use `sanmu-skills@VERSION` with the published version number, without the leading `v`. In mainland China you can choose the npmmirror registry.

### Standalone skills

For WorkBuddy, Codex, DeepSeek Harness, Claude Code or another agent that can load a skill directory, install the complete folder including `scripts/` and `references/`. Enable file and terminal access for local commands. A single `SKILL.md` provides guidance only. Use the client's import feature or, where supported, pick a name from the table and run the installer below. This does not register MCP tools or a workbench. Third-party catalogs can lag behind GitHub.

```sh
npx skills add luffysolution-svg/sanmu-skills --skill sanmu-paper-search
```

| Standalone task | What you need |
| --- | --- |
| Search and verify citations | Python 3.10+ and a network connection for new searches. Saved runs can be checked offline. |
| Read a paper or compare figures | Accessible source material. PDF text search and image extraction need PyMuPDF. |
| Convert a text PDF or PPTX | Python dependencies. Full paper validation also needs Node.js and KaTeX. Only cloud OCR needs a MinerU token. |

## First run and updates

The following commands apply to the full plugin.

- Run `node scripts/sanmu.mjs doctor` from the installed package root to check dependencies. The first conversion prepares private dependencies automatically. Run `node scripts/sanmu.mjs setup` to prepare them ahead of time.
- For text PDFs, try `local_fast`. MinerU cloud OCR uploads files and may use paid credits. Configure `MINERU_API_TOKEN` in Settings only when needed. Zotero writes require a running local Zotero 8+ instance and permission.
- Update from the original source, restart the session and check `node scripts/sanmu.mjs --version`. Keep your data directory and settings. See the [user guide in Chinese](https://github.com/luffysolution-svg/sanmu-skills/blob/main/docs/guide.md) for configuration, history, shortcuts and troubleshooting.

## Community

**QQ group 1139471080** · 三木文献检索交流群

<details>
<summary>Scan with QQ to join</summary>

<img src="https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/qq-group.jpg" width="280" alt="Scan with QQ to join · 1139471080">

</details>

[Report an issue](https://github.com/luffysolution-svg/sanmu-skills/issues) with the host and plugin versions, reproducible steps and redacted errors. Keep credentials and unpublished material private.

[MIT license](LICENSE) · [Developer documentation](https://github.com/luffysolution-svg/sanmu-skills/blob/main/docs/development/README.md)
