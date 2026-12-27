# Install Sanmu in DeepSeek Harness, Codex or Claude Code

Choose the full plugin for the workbench, history, Zotero integration and 24 MCP tools. For a single task, install a standalone skill. Use one installation method per client to avoid duplicate instructions.

## DeepSeek Harness {#deepseek}

1. Open **Plugins → Add Plugin** in the desktop app, enter the package name below and enable it.
2. Open a conversation. Choose **Sanmu Paper Search** from the right sidebar or the conversation header.
3. Select Crossref in the filters and search for a topic. Once you see titles and DOIs, try [following citations](https://luffysolution-svg.github.io/sanmu-skills/en/search/).

```text
sanmu-skills
```

**Missing from Discover?** Install by name. To browse the project’s own catalog, follow the [DeepSeek guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.md), enable the experimental Custom plugin indexes bundle and add this source.

```text
https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/distribution/deepseek/index.json
```

## Codex {#codex}

Use a Codex CLI with marketplace support. After installation, open a new session, ask for `open_panel` and follow the local link.

```sh
codex plugin marketplace add luffysolution-svg/sanmu-skills
codex plugin add sanmu-skills@sanmu-skills
```

## Claude Code and Pi {#claude}

Add the marketplace and install the plugin. Start a fresh Claude Code session and request `open_panel`.

```sh
claude plugin marketplace add luffysolution-svg/sanmu-skills
claude plugin install sanmu-skills@sanmu-skills
```

For Pi 1.4 or later, run `pi install npm:sanmu-skills`. To use the workbench in a browser, run the command below. Stop it with Ctrl+C. Standalone execution requires Node.js 22.20+ and Python 3.10+. Git installations also require Git.

```sh
npx --yes sanmu-skills panel
```

## Install just one skill {#skills}

Extract the skill ZIP from the [latest release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) into a directory your client reads. Keep `SKILL.md`, `scripts/` and `references/` together. With a supported installer, you can also run this command. Replace the final name with `sanmu-doc2md` or `sanmu-paper-reader` as needed.

```sh
npx skills add luffysolution-svg/sanmu-skills --skill sanmu-paper-search
```

Reload the session, ask the assistant which path it loaded and compare `metadata.version` in that copy of `SKILL.md`. Grant file and terminal access for scripts. Standalone skills do not register MCP tools or a sidebar.

## Updating and troubleshooting {#update}

Update through the original channel. In DeepSeek Harness, check for updates on the plugin page. If a registry lags, specify `sanmu-skills@{{version}}` or paste the [stable TGZ link](https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz) into Add Plugin. ZIP files are for manual installs.

If your agent still refers to old scripts, check for duplicate skill directories. Preserve local edits and data before disabling unused copies. Keep the retired `dsh-plugin-sanmu-sidebar` disabled.
