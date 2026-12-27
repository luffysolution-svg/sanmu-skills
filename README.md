<div align="center">

# sanmu-skills

**三木的科研 Agent Skills 合集**

文档转换 · 文献精读 · 文献检索：把实际科研中沉淀的工作方法，整理成可安装、可复用的技能。

[![Release](https://img.shields.io/github/v/release/luffysolution-svg/sanmu-skills?label=release)](https://github.com/luffysolution-svg/sanmu-skills/releases/latest)
[![自动化测试](https://github.com/luffysolution-svg/sanmu-skills/actions/workflows/tests.yml/badge.svg)](https://github.com/luffysolution-svg/sanmu-skills/actions/workflows/tests.yml)
[![Agent Skills](https://img.shields.io/badge/Agent%20Skills-standard-orange.svg)](https://agentskills.io)
[![MIT 许可证](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**简体中文** · [English](README.en.md)

[技能一览](#技能一览) · [效果图览](#效果图览) · [安装](#安装) · [使用](#使用) · [参与贡献](#参与贡献)

</div>

## 技能一览

| 技能 | 一句话 | 适合的请求 |
| --- | --- | --- |
| [**sanmu-doc2md**](skills/sanmu-doc2md/README.md) | 把论文、教材、课件转成保留公式、高清图表和页码来源的 Markdown 知识库 | “把这本扫描教材按章转成 Markdown”“论文转 Obsidian 笔记，公式别乱” |
| [**sanmu-paper-reader**](skills/sanmu-paper-reader/README.md) | 精读论文和 SI，每个结论都能追回原文位置和实验条件 | “精读这篇，解释 Fig. 4”“比较这三篇的产氢性能能不能直接比” |
| [**sanmu-paper-search**](skills/sanmu-paper-search/README.md) | 从课题、论文或作者出发找文献，如实记录查了哪里、漏了什么 | “帮我找 FLP 光热产氢的论文”“这篇被撤稿了吗”“下载它的 SI 原图” |

三个技能可以单独用，也可以串起来：**检索** → 拿到 PDF / SI → **转换** → **精读**。任何一个没装，其余两个照常工作。

### sanmu-doc2md

- **按文档类型选路**：教材按章拆分，课件按讲次整理，论文独立成篇并与 SI 双向链接。
- **公式和图表不走样**：全量 KaTeX 预检，图表优先取源文件原图，多面板碎图可回源重裁。
- **错了能追回去**：保留原页页码，所有修正都写进带原值守卫的 repairs 文件，原始 OCR 不动。
- **接上 Zotero**：同步元数据、阅读笔记和 PDF 批注，写入经官方 MCP 执行并回读确认。

### sanmu-paper-reader

- **五种场景**：单篇精读、跨文献比较、跨学科迁移、跨主题组织、知识库问答。
- **证据可追溯**：每个论断记录原文位置、单位和工况，作者结论、你的解读、待验证假设分开写。
- **材料化学检查项**：合成表征、催化电化学、DFT、光谱机理、性能比较，按论文实际内容挑选。
- **按需增强**：图文对照、Mermaid 机理图、复现准备 SOP 草案、Benchmark 表、SI 定向检索。

### sanmu-paper-search

- **多源检索**：OpenAlex、Semantic Scholar、Crossref，可选 SciVerse（结构化文献、全文语义 RAG 与引文关系）、AI4Scholar（S2、Google Scholar、专利、PubMed）、Serper 和 Exa 语义补搜。
- **期刊分区与科研辅助**：easyScholar 分区、IF、CCF 与预警标注；SciVerse Paper Schema 结构化论文剖析与复现材料包；AI4Scholar 科研绘图、矢量化和自动引文。
- **引文扩展与作者消歧**：参考文献、施引文献、相似论文分开记录；同名作者用稳定 ID 与课题方向锚定。
- **全文、原文切片与 SI**：Europe PMC 免 Key 获取 JATS 全文和补充材料原图包并核验撤稿与勘误；SciVerse 按 Unicode 码点偏移读取原文 Markdown 并提取正文高清原图。
- **如实报告**：成功、零结果、截断、失败分开记录，不把“没查到”说成“不存在”。

## 效果图览

宽窗口并排显示阅读队列与正文。窄侧栏点标题阅读，返回后继续浏览原位置。以下使用合成题录。[检索路径](https://github.com/luffysolution-svg/sanmu-skills/raw/main/docs/development/workbench/reader/path-685.png) · [设置](https://github.com/luffysolution-svg/sanmu-skills/raw/main/docs/development/workbench/reader/settings-390.png) · [更多截图与测试条件](https://github.com/luffysolution-svg/sanmu-skills/tree/main/docs/development/workbench)

![论文阅读器与阅读队列](https://github.com/luffysolution-svg/sanmu-skills/raw/main/docs/development/workbench/reader/read-1440.png)

## 安装

完整插件包含 **3 个技能、统一 CLI 和 24 个 MCP 工具**。ZCode 和 DeepSeek Harness 内嵌同一工作台，其他终端宿主可打开浏览器工作台。需要 **Node.js ≥22.20、Python ≥3.10**，从 GitHub 安装还需 Git。下载见 [最新 Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest)。

### 安装渠道一览

| 渠道 | 安装方式 | 包含 |
| --- | --- | --- |
| **Claude Code** | 一步安装，见下文 | 3 技能 + CLI + MCP + 浏览器工作台 |
| **Codex** | 添加仓库市场后安装，可复制为一行 | 3 技能 + CLI + MCP + 浏览器工作台 |
| **Pi ≥1.4** | `pi install git:github.com/luffysolution-svg/sanmu-skills` | 3 技能 + CLI + 原生 MCP + 浏览器工作台 |
| **DeepSeek Harness** | 桌面端【插件 → 添加插件】输入包名 `sanmu-skills`（国内选中国大陆镜像源）；亦支持 GitHub / TGZ | 3 技能 + CLI + MCP + 完整工作台 |
| **ZCode** | 桌面端插件市场 UI 或 Release 插件 ZIP | 3 技能 + MCP + 常驻侧栏工作台 |
| **npm / npx skills**（通用） | 全局 `npm i -g skills` 后执行 `skills add` 或免安装直接 `npx skills add luffysolution-svg/sanmu-skills` | 技能说明与各技能脚本，可单选；不含完整宿主 MCP 安装 |
| **腾讯 SkillHub** | [doc2md](https://skillhub.cn/skills/sanmu-doc2md) · [reader](https://skillhub.cn/skills/sanmu-paper-reader) · [search](https://skillhub.cn/skills/sanmu-paper-search) | 单个技能 |
| **WorkBuddy** | 客户端【专家·技能·连接器 → 技能】中搜索“三木” | 单个技能 |
| **skills.sh / SkillsMP** | [合集页面](https://skills.sh/luffysolution-svg/sanmu-skills)，使用 npx 命令安装 | 技能说明与各技能脚本 |
| **GitHub Release** | 合集 ZIP、ZCode ZIP、各平台技能 ZIP 与完整 `.tgz` | 详见[渠道发布说明](https://github.com/luffysolution-svg/sanmu-skills/blob/main/distribution/README.md#构建产物) |

同一宿主选择一种安装方式即可，同时用插件和 npx 安装会重复加载技能。仓库自建 marketplace 不代表 Anthropic、OpenAI 或 ZCode 官方收录；Pi 包目录、npm 与 DSH 的包生态也不代表已通过官方商店审核。

### 让助手安装

> 请按当前宿主在下方选择一种安装方式。先检查已有安装和本地修改，保留配置与资料。完整插件安装后运行 `node "<安装根>/scripts/sanmu.mjs" doctor` 并报告可用工具、工作台入口和缺失依赖。凭证只检查是否配置，避免输出原值。

### Claude Code

一步安装：

```bash
claude plugin install sanmu-skills --marketplace luffysolution-svg/sanmu-skills
```

也保留先添加市场再安装的方式：

```bash
claude plugin marketplace add luffysolution-svg/sanmu-skills
claude plugin install sanmu-skills@sanmu-skills
```

会话内也可使用 `/plugin install sanmu-skills --marketplace luffysolution-svg/sanmu-skills`。

### Codex

两步可复制为一行：

```bash
codex plugin marketplace add luffysolution-svg/sanmu-skills && codex plugin add sanmu-skills@sanmu-skills
```

需要支持 `plugin marketplace` 的新版 Codex CLI。安装后重开会话，可在 `/plugins` 中管理。

### Pi

```bash
pi install git:github.com/luffysolution-svg/sanmu-skills
```

需要 **Pi ≥1.4**，通过宿主原生 `registerMcpServer` 接入完整 MCP，无需第三方桥接扩展。

### DeepSeek Harness（DSH）

已验证 **DSH 0.2.1-rc.3、0.2.2-rc.5、0.3.0-rc.5 与 0.4.0-rc.1** 等运行时，兼容范围见 [package.json](package.json) 的 `engines.dsh`（覆盖 `0.4.x`）。支持会话输入框草稿追加（保留已有内容且不自动发送）、离线 Markdown / 公式 / 表格 / 原图预览与一键打开文件位置。独立 Node.js 环境需 **≥22.20**，文档解析另需 Python ≥3.10。

#### 桌面端安装

保持旧的 `dsh-plugin-sanmu-sidebar` 禁用。在 DSH 桌面端打开 **插件（Plugins）→ 添加插件（Add Plugin）**，推荐直接输入 npm 包名：

```text
sanmu-skills
```

国内用户在下拉「安装源」中选择 **中国大陆镜像源（`registry.npmmirror.com`）** 即可高速安装。若刚发版未满 24 小时遇到 pnpm 新版本保护提示，可在确认框中放行，或显式填入版本号（如 `sanmu-skills@1.12.1`）。

备选方式：也可输入 GitHub 标识或 [Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) 中的完整 TGZ 下载地址：

```text
github:luffysolution-svg/sanmu-skills
https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz
```

安装确认后启用 `sanmu-skills`，即可直接在对话头部或右侧栏打开完整工作台。桌面端保留的 `desktop` profile 通过这个界面管理，普通 `dsh` CLI 不管理该 profile。已有的其他 profile 可使用：

```bash
# 从 npm / 中国大陆镜像源安装（推荐）
dsh plugin --profile <已有的非desktop-profile名> add sanmu-skills
# 备选：指定 GitHub 标识
dsh plugin --profile <已有的非desktop-profile名> add github:luffysolution-svg/sanmu-skills
```

### ZCode

在 **ZCode 桌面端插件市场 UI** 添加 `luffysolution-svg/sanmu-skills` 仓库并安装插件；也可从 [GitHub Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) 下载 `sanmu-paper-search-zcode-plugin-<版本>.zip`，解压后通过 UI 的本地插件市场入口加载。此单独 ZIP 也包含全部 3 个技能、完整 MCP、关系图谱、Zotero 联动和文档解析工作台。普通桌面用户无需全局 `zcode` 命令，加载时选择自己实际解压的位置。

### 只安装技能 / 手动安装

按需选择技能，或从 `skills/` 复制单个完整目录到助手的技能目录。第三方依赖按各技能说明准备。

```sh
npx skills add luffysolution-svg/sanmu-skills --skill sanmu-doc2md sanmu-paper-reader sanmu-paper-search
```

### 完整包的运行环境与配置

完整包首次文档解析会自动把 Python 第三方依赖装入**数据目录中的私有 venv**，把 KaTeX 准备到 `<数据目录>/doc2md-node/`，不写插件安装缓存或系统环境。可提前运行 `setup`；`doctor` 只读取状态，不安装依赖。

```bash
node "<安装根>/scripts/sanmu.mjs" doctor
node "<安装根>/scripts/sanmu.mjs" setup
```

`SANMU_DATA_DIR` 可显式指定数据目录，`SANMU_PYTHON` 可指定 Python 解释器；`SANMU_NO_AUTO_SETUP=1` 关闭首次使用时的自动依赖准备。若默认 PyPI / npm 官方源连接失败或超时，`setup` 会自动回退至国内 HTTPS 镜像（PyPI 清华/阿里源与 `registry.npmmirror.com`）；也可通过 `SANMU_PIP_INDEX_URL`、`SANMU_NPM_REGISTRY` 指定内网/自定义镜像，或设 `SANMU_DISABLE_MIRROR_FALLBACK=1` 关闭自动回退。API Key 仍需自行填入工作台「设置」或宿主 userenv：免费检索可不填 Key 起步，付费来源需相应账户与额度，MinerU 云端 OCR 需 `MINERU_API_TOKEN`；`local_fast` 可做本地原生提取。Zotero 写入需本机运行 **Zotero 8+** 并允许写授权；可移植 `zotero_library` 工具支持添加笔记和更新条目并回读确认，不直接写数据库。

## 使用

装好后直接用自然语言描述任务，助手会自动选用对应技能：

> 把这份扫描教材整理成 Markdown 知识库，按章节组织，保留公式和高清图表，并完成全量校验。

> 精读这篇光催化论文，解释 Fig. 4 和 Fig. 5，区分实验观察和机理推断。

> 围绕 MatterGen 这篇论文分别找参考文献、施引文献和相似研究，看看哪些已经在我的 Zotero 里。

各技能的运行环境、命令和能力边界见各自的使用指南。

## 参与贡献

请先读[开发与测试指引](https://github.com/luffysolution-svg/sanmu-skills/blob/main/AGENTS.md)。界面改动遵循[工作台设计规范](https://github.com/luffysolution-svg/sanmu-skills/blob/main/DESIGN.md)，打包见[渠道发布说明](https://github.com/luffysolution-svg/sanmu-skills/blob/main/distribution/README.md)。

## 许可证

[MIT](LICENSE)
