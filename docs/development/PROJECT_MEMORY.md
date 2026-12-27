# sanmu-skills 跨 Harness 开发与发布项目记忆主文档

本文记录宿主契约与发版流程。模块所有权见[架构地图](ARCHITECTURE.md)，重构决策和未决事项见[治理记录](GOVERNANCE.md)，设计与验收见[工作台规范](../../DESIGN.md)。

当前维护版的本地与线上状态见[分发核验](CHANNELS.md)，面向用户的版本要点见[更新记录](../../CHANGELOG.md)。从 1.13.0 起，渠道构建产生 7 份归档和 1 份校验清单。历史发版回执保留当时数量。

## 一、项目范围

三项独立技能负责文献检索、文档转换与证据精读。完整插件另提供统一 CLI、24 个 MCP 工具和离线工作台。工作台可用 `?` 查看快捷键。跨批次检索、预览边界、诊断及手动探活见[维护说明](WORKBENCH_OPERATIONS.md)。宿主按实际注册名称发现工具，DSH 的 `mcp__sanmu-paper-search__` 是其原生前缀。

- **本机维护入口**：`E:\开发\sanmu-skills`。隔离开发使用此仓库的 Git worktree。知识库和用户目录不再维护副克隆。运行时使用包内相对路径，保留宿主的标准技能安装位置。
- **本地资料**：迁移前的检索记录、配置、发布回执及调研证据保存在已排除的 `.local/`，禁止提交或打包。`dist/` 仅存可重新生成的构建和验证产物。

---

## 二、代码布局与单源架构原则

```
.
├── src/                        # [单源] 模块化源码（仅仓库维护，不打入发布归档）
│   ├── shared/                 # MCP 与面板共享契约（contracts.mjs）与统一错误模型（errors.mjs）
│   ├── mcp/                    # 28 个无环分层 ES 模块（含 tools/ 注册层与 export-utils.mjs）
│   └── panel/                  # 工作台 HTML 模板、编号 CSS 切片与编号 JS 切片
├── skills/                     # [单源] 三项技能标准源码（业务逻辑与 Python 核心）
│   ├── sanmu-doc2md/           # OCR、文档切片、LaTeX 校验与 KaTeX 预览
│   ├── sanmu-paper-reader/     # 文献图文对照、精读评估与证据提取
│   └── sanmu-paper-search/     # 多源检索、引文网络、OA/SI、Zotero 核心
├── scripts/                    # [运行时] 共享 Node MCP 单文件产物、可移植 CLI 与运行时
│   ├── sanmu.mjs               # 统一命令行入口
│   ├── mcp-server.mjs          # 24 项 MCP 工具单文件产物（由 src/shared + src/mcp 装配）
│   ├── runtime.mjs             # Python 私有 venv、依赖自检与锁管理
│   ├── panel-server.mjs        # 独立浏览器工作台安全服务端（Origin/SameSite Strict）
│   ├── dsh-client.js           # DeepSeek Harness 原生客户端适配层
│   └── zotero-tools.mjs        # 本机 Zotero 8+ 桌面端 API 联动
├── assets/                     # [运行时] 图标、Logo 与完整单文件工作台（panel.html，由 src/panel 装配）
├── distribution/               # [分发] 各渠道外壳、装配与构建脚本及发布测试
│   ├── manifest.json           # 项目发布与渠道元数据清单
│   ├── assemble.py             # 零依赖确定性单文件装配器（src/ -> mcp-server.mjs & panel.html）
│   ├── build.py                # 自动化组装、静态校验与多渠道打包引擎
│   ├── deepseek/               # DeepSeek 自建市场索引生成器与 index.json
│   ├── zcode/sanmu-paper-search/ # ZCode 独立插件外壳与 DSH 适配器
│   └── tests/                  # 打包回归与多平台归档一致性测试
├── tests/                      # 离线回归、架构守卫（tests/architecture）、各宿主集成测试与夹具
└── 各宿主描述文件               # plugin.json、mcp.json、cordis.patch.yml 等
```

并行维护前按[架构地图](ARCHITECTURE.md)确认修改入口、状态归属和测试。批次、决策、复核结果与待确认项见[治理进度](GOVERNANCE.md)。涉及页面先读根目录 [DESIGN.md](../../DESIGN.md)。

### 单源原则（Single Source of Truth）
1. **技能业务逻辑仅存在于 `skills/`**：严禁在宿主外壳或发布目录下维护分叉的 Python 代码。
2. **工作台与 MCP 模块化单源、单文件分发**：业务逻辑模块维护在 `src/shared/`、`src/mcp/` 与 `src/panel/`；修改 `src/` 后运行 `python distribution/build.py sync-bundles` 确定性装配单文件 `scripts/mcp-server.mjs`、`assets/panel.html` 及 ZCode 已跟踪外壳镜像并提交。构建与 CI 只校验并分发，拒绝同版本内容漂移，且严禁将 `src/` 打入发布归档。
3. **平台专用元数据在构建时注入**：源码 `SKILL.md` 保持标准 Agent Skills 规范，`metadata.version` 随版本同步。SkillHub 的 `slug`、顶层版本与展示名由 `distribution/build.py` 按 `manifest.json` 自动处理。

---

## 三、各宿主技术架构与挂载机制

### 1. DeepSeek Harness (DSH) 桌面端
- **运行环境**：DSH 兼容范围以根 `package.json` 的 `engines.dsh` 为准，0.2 至 0.4 RC 的能力差异、验证版本及限制见 [DSH 适配记录](DSH.md)，Node.js `>=22.20.0`。
  - 0.3.0-rc.5 桌面包内置 Electron 44.11.5 和 Node 24.22.3，已在隔离 Node 模式验证。
  - 关键适配：`resolveNodeInvocation` 必须将 Electron 进程环境变量设为 `ELECTRON_RUN_AS_NODE=1`，且包管理器的 `pnpm` 参数不能当成 Node 参数传给运行时。
- **宿主与客户端配对**：
  - Host 适配器：`distribution/zcode/sanmu-paper-search/scripts/dsh-plugin.mjs`。
  - Client 适配器：`scripts/dsh-client.js`（独立外壳中为 `distribution/zcode/sanmu-paper-search/scripts/dsh-client.js`，loader ID 对齐为 `sanmu-paper-search`）。
  - Cordis 补丁：`cordis.patch.yml` 必须使用**包名**（合集为 `sanmu-skills`，独立外壳为 `sanmu-paper-search`），不能写相对路径，以便 DSH 客户端发现 `./client` 导出与 locale 元数据。
- **1:1 原生 UI 还原架构**：
  - 原生 React 容器挂载于右侧栏 `sidebar.right.pane.tab`（Kind `sanmu-paper-search`）并在会话操作栏 `conversation.session.header.actions` 注册快捷按钮。
  - **不启动额外的 HTTP 监听器/端口**：通过既有认证连接的 `sanmuWorkbench/request` RPC 获取完整 `panel.html`，经 Agent lookup 绑定会话、权限和工作区；不经过命令日志。只读 `GET /sanmu-paper-search/workbench` 保留兼容入口，按宿主版本校验请求或已认证的 owner peer。
  - 原生容器使用 `iframe srcDoc` 加载该完整文档，完全保留 ZCode 相同的 DOM 结构、CSS 样式、力导向物理引擎、时间轴与全部交互。
- **受控消息桥接（Message Bridge）**：
  - `tools/call` 经 RPC 进入宿主策略流水线。新注册表按 Agent 发现并绑定定义，批量接口读取首个结果，旧版单次接口按能力在调用前选择，禁止失败后切换签名重放。工具绑定工作区，操作不写聊天日志。
  - `ui/insert-draft`（支持草稿接口的 DSH 0.4.x）：通过 `SessionInputResolver.requestDraftInitialization(..., { whenDraftExists: 'append' })` 将分析/对比/精读草稿追加写入会话输入框并聚焦，完整保护用户已有草稿、绝不自动发送；旧版或繁忙时优雅降级剪贴板。`ui/message` 保留兼容。
  - **受控文件导出与异步交互**：系统文件/目录选择器（`pick_system_path`）全平台异步非阻塞执行，支持本地 PDF 手动导入、批量多选解析与中途停止任务、RIS/BibTeX/CSV/Markdown/SVG 导出、脱敏备份恢复、单通道 API 连通测试与旧历史存储清理。
  - **上下文消费防串染原则**：会话交接（sendToChat）在 dispatch 时立即消费当前 `modelContext` snapshot 并清空，失败不恢复全局缓存，防止前一篇论文的元数据残留至下一条无关消息。
  - **详情页**：`locale/{zh,en}.json` 的 `meta.detail` 指向包根 `README.md` 和 `README.en.md`。写入正文字符串会导致 0.3.0-rc.5 和 0.4.0-rc.1 的读取器拒绝详情。用含 `@deepseek-ai/dsh-plugin-detail` 的官方运行时复测，见 [DSH](DSH.md)。
  - **主题与字体同步**：从宿主 `document.body` 的计算样式获取主题及正文字体、代码字体，兼容新旧变量名，在动画帧后同步到 iframe。详见 [DSH 适配记录](DSH.md)。
- **避坑红线**：
  - 曾安装的单文件旧插件 `dsh-plugin-sanmu-sidebar`（硬编码 55497 端口）必须在 profile 中保持禁用，严禁重复启用。

### 2. ZCode 桌面端
- **外壳配置**：合集用根 `.zcode-plugin/plugin.json`。独立包改 `distribution/zcode/sanmu-paper-search/.zcode-plugin/plugin.json`，执行 `sync-shell` 生成同包的 `.claude-plugin/plugin.json`。
- **挂载模式**：
  - `ui.surfaces` 注册 `ui://sanmu-paper-search/panel.html`，以原生 Webview 侧栏挂载。
  - **单一 Server 规范**：MCP Server 键名统一收敛为 `sanmu`，消除历史版本 `sanmu` 与 `sanmu-paper-search` 双重声明导致的万级 Token 重复占用。
- **Zotero 联动**：直连本机 `http://127.0.0.1:23119`，支持分类读取、条目存入、PDF 自动关联、一键撤销（undo）与桌面定位。
- **缓存保护原则**：用户当前工作的 ZCode 插件安装缓存属于受保护环境，发布或测试时**严禁擅自覆盖、清空或重建低于当前版本的旧缓存**。

### 3. Claude Code & OpenAI Codex
- **Claude Code**：`.claude-plugin/plugin.json`、`.claude-plugin/marketplace.json` 与 `.mcp.json`，支持 `claude plugin marketplace add` 及直接加载。
- **Codex**：`.codex-plugin/plugin.json`、`.agents/plugins/marketplace.json`、`mcp.json` 与 `.codex-plugin/mcp-env.json`。
- **边界**：自建 Git 仓库市场不等于进入 Anthropic / OpenAI 官方公开目录，不作夸大宣称。

### 4. Pi 扩展
- `package.json` 声明 `"pi": { "skills": ["./skills"], "extensions": ["./extensions/pi.ts"] }`。
- `extensions/pi.ts` 调用官方 `registerMcpServer` 挂载 24 工具，支持 `pi install`。

### 5. 腾讯 SkillHub
- **SkillHub**：三个独立单技能包（`sanmu-doc2md`、`sanmu-paper-reader`、`sanmu-paper-search`），版本与合集一致。必须排除 `LICENSE`（平台拒绝无扩展名文件），解压累计 ≤50 MiB，单包 ≤200 文件、≤10 MB。

---

## 四、版本发布标准与严格工作流

发布新版本是一项严肃的工程操作，必须严格遵循以下步骤与约束，**不得跳步**：

### 1. 发布前准备与版本号对齐
发布版本由 `distribution/manifest.json` 的 `version` 决定。调整后运行 `python distribution/build.py sync-versions`，检查三份 `SKILL.md`、doc2md 辅助包、宿主清单、带版本的市场条目、运行文件及镜像差异。该命令保留文件换行，不改 DeepSeek 固定提交索引。修改 `src/` 时使用 `sync-bundles`，只改外壳镜像的来源文件时使用 `sync-shell`。两条命令后均需校验并将生成文件纳入提交。文档中描述历史版本的段落单独核对。

### 2. Git 跟踪原则（严防静默漏包）
`distribution/build.py` 的核心设计机制是**只打包 Git 已跟踪（tracked / staged）的文件**。
- **任何新增的运行文件、语言包、脚本或资产，必须先执行 `git add`**。
- 未跟踪的文件不会被打包；如果属于必选运行时，构建校验会直接报错终止。

### 3. 静态检查与完整离线回归
在执行构建前，在当前工作树根目录运行并通过全部检查：
```bash
# 1. 静态分发、架构守卫与元数据检查
python distribution/build.py check
python distribution/check_npm.py
npm exec --yes --package=typescript@5.9.3 -- tsc -p tsconfig.panel.json
python tests/architecture/check_panel_bindings.py
ruff check skills --select F821,F822,F823
python tests/architecture/check_architecture.py
python -B -m unittest discover -s tests/architecture -v

# 2. 格式与换行一致性检查（保持原文件 LF / CRLF，不产生多余空白差异）
git -c core.whitespace=cr-at-eol diff --check
git -c core.whitespace=cr-at-eol diff --cached --check

# 3. 核心分发、模块与跨宿主回归
python -B -m unittest discover -s distribution/tests -v
# 已安装 CLI 时在临时目录验证宿主（PowerShell 先设 $env:SANMU_TEST_HOSTS="1"）
SANMU_TEST_HOSTS=1 python tests/harnesses/test_marketplace_hosts.py
node --test tests/mcp/*.mjs
node --test tests/harnesses/*.mjs
node --test tests/zcode-paper-search/test_mcp_server.mjs tests/zcode-paper-search/test_panel.mjs

# 4. 技能级 Python 离线测试
python -m unittest discover -s tests/sanmu-paper-search -v
python -m unittest discover -s tests/sanmu-paper-reader -v
python -B tests/sanmu-doc2md/_selftest.py

# 5. 页面变更额外运行浏览器布局与视觉回归检查
python tests/zcode-paper-search/check_design.py
python tests/zcode-paper-search/check_layout.py
python tests/zcode-paper-search/check_visual_regression.py --metrics dist/layout/metrics.json
python tests/zcode-paper-search/check_reader.py --out dist/layout/reader
python tests/zcode-paper-search/check_workbench.py
```

### 4. 正式构建打包
构建输出必须指定一个全新的、唯一的目录（构建器严禁覆盖已有输出目录）：
```bash
python distribution/build.py build --flat --out dist/release-<version>-<date>
```
发布目录只包含 5 个 ZIP、2 个内容相同的 TGZ 和按文件名校验的 `SHA256SUMS`。必须保留固定文件名 `sanmu-skills.tgz` 供 dshmarket 跟踪。需要独立渠道目录时在另一新目录省略 `--flat`，见[归档用途](../../distribution/README.md#构建产物)。

验证归档时，`--runtime` 指向已经准备好 Python 和 KaTeX 的隔离数据目录。在临时工作区从两个 ZIP 的 ZCode 清单启动 MCP，读取工作台，运行本地合成 PDF 解析、独立校验与阅读清单检查。

```sh
python tests/harnesses/artifact_smoke.py <合集ZIP> --runtime <隔离数据目录>
python tests/harnesses/artifact_smoke.py <ZCode独立ZIP> --runtime <隔离数据目录>
```

### 5. 源码提交与 DeepSeek 市场索引两阶段固定
DeepSeek 市场索引（`distribution/deepseek/index.json`）遵守官方 Format 1，其 `commit` 字段必须精确指向包含完整包的真实 40 位 Git Commit SHA。为避免自引用死锁，必须采用**两阶段提交**：
```bash
# 第一阶段：提交所有功能源码与版本更新
git add --update
git add <所有新增的运行时与测试文件>
git commit -m "fix/feat: <发布说明>"

# 获取刚刚生成的源码 Commit SHA
SOURCE_COMMIT=$(git rev-parse HEAD)

# 第二阶段：以该 SHA 生成固定的市场索引并单独提交
python distribution/deepseek/generate_index.py --commit $SOURCE_COMMIT
git add distribution/deepseek/index.json
git commit -m "chore(dsh): pin v<version> marketplace to verified source"
```

### 6. 标签创建与 GitHub Release 发布
```bash
# 打版本标签（指向最终包含索引的提交）
git tag -a v<version> -m "sanmu-skills v<version> release"

# 先 fetch 并确认 origin/main 是当前 HEAD 的祖先，从通过检查的工作树原子推送
git push --atomic origin HEAD:refs/heads/main refs/tags/v<version>

# 平铺上传全部 8 项发布资产至 GitHub Release
gh release create v<version> <平铺资产目录>/* \
  --repo luffysolution-svg/sanmu-skills \
  --verify-tag \
  --title "v<version> · <标题>" \
  --notes-file <发布说明.md>
```

### 7. 发布后验证与 DeepSeek Harness 全生态多平台联动清单
每次发布新版本（尤其涉及 DeepSeek Harness 插件更新）必须按以下清单逐一核对全部渠道，不得只看 GitHub Release 而遗漏国内镜像或社区插件市场：
1. **重新下载远端资产校验**：使用 `gh release download` 将 GitHub 上的 8 项资产下载到临时目录，逐一比对 SHA-256，确保 CDN 传输无损且与 `SHA256SUMS` 100% 一致，且固定文件名 `sanmu-skills.tgz` 已更新。
2. **npm 官方源 Trusted Publishing（OIDC 自动发布与 README 呈现）**：
   - 绑定关系（已在 npmjs.com 验证为 `Status: Valid`）：仓库 `luffysolution-svg/sanmu-skills`、工作流 `.github/workflows/publish-npm.yml`、权限 `Allow npm publish`；账号策略保持 `Require two-factor authentication and disallow bypass 2fa tokens`。
   - 触发与机制：创建 GitHub Release（`release: [published]`）或手动 `workflow_dispatch` 时，工作流以最小权限（`contents: read` + `id-token: write`）、Node 24（npm ≥ 11.5.1，且 `actions/setup-node` **不设置 `registry-url`**，避免生成空的 `_authToken` 干扰 OIDC）自动执行 `build.py check`、`check_npm.py`、`check_architecture.py` 及标签/版本一致性核对。
   - **README 嵌入机制**：直接 `npm publish <file>.tgz` 不会执行 `pkg.prepare()`，导致 npm Packument 缺失 `readme` 字段。工作流先构建经校验的 `sanmu-skills-<version>.tgz`，再将其解压到隔离洁净目录 `dist/npm-stage/package`（核对存在 `README.md` 且零 `src/`/`tests/` 泄漏）并执行 `npm publish dist/npm-stage/package --access public --provenance`，从而同时写入完整 `README.md`、保留 `bin.sanmu` 并生成 **SLSA v1 Sigstore Provenance** 认证。
   - **异步扫描与核验节奏**：npm Registry 2026 异步安全扫描会先返回 `Your package is being processed`（首次建包还会短暂出现 `0.0.0-stage` 占位），约 3–4 分钟后自动将 `dist-tags.latest` 切换至新版本。发版后须核验 `Publish npm package (OIDC)` 绿灯，并查询 `https://registry.npmjs.org/sanmu-skills` 确认 `dist-tags.latest`、`readmeFilename: "README.md"`、`dist.fileCount`（和本次 `check_npm.py` 的结果比对）与 `dist.attestations.provenance`；`www.npmjs.com` 前端 Readme 渲染缓存可能略晚于 Registry 刷新。
3. **中国大陆 npm 镜像源（`registry.npmmirror.com`）与首次依赖回退**：
   - DSH 桌面端国内用户默认选「中国大陆镜像源（`registry.npmmirror.com`）」。npm 官方源生效后，必须检查 `https://registry.npmmirror.com/sanmu-skills` 的 `dist-tags.latest` 与对应 `.tgz` 能否正常下载（避免停留在旧版或 `0.0.0-stage`）；若未同步，执行 `curl -X PUT https://registry.npmmirror.com/sanmu-skills/sync` 触发刷新后复查。
   - 注意 DSH 内置 pnpm 11 的 **24 小时新版本冷却期**（`minimumReleaseAge`）：发版未满 24 小时时，`dsh plugin add sanmu-skills` 可能跳过新版，验证或引导用户即时升级时应提示精确版本号 `sanmu-skills@<version>`。
   - 运行时首次装依赖（[scripts/runtime.mjs](../../scripts/runtime.mjs)）须维持国内 HTTPS 镜像自动回退（PyPI 清华/阿里源、`registry.npmmirror.com`）及 `SANMU_PIP_INDEX_URL` / `SANMU_NPM_REGISTRY` 显式覆盖。
4. **`awesome-dsh-plugin` / `dshmarket.com` / `dsh-plugin-catalog` 核验**：
   - 分开检查社区详情页正文、截图、Discover 索引中的包名与版本。详情页可用时索引仍可能缺项。版本与下载量由其 `scripts/probe-npm.mjs` 每日定时探测 `package.json` + npm Registry 自动刷新（无需改 YAML 提 PR）；确认 `package.json` 的 `repository` 反链、`engines.dsh`、`dsh` 字段与产物零明文 `http://` 链接均保持合规。
   - 详情页截图由其 `scripts/probe-screenshots.mjs` 自动读取仓库根目录 [`screenshots.json`](../../screenshots.json)（1–8 张相对路径，无前导 `/` 与 `..`）；若重命名或增删工作台截图，须同步更新 `screenshots.json` 并验证全部图片返回 HTTP 200。
5. **`dsh-market.com` 创意工坊（`zhu1090093659/dsh-community-plugins`）版本同步**：
   - 该平台数据源为 `community.json`（已提交收录 [PR #343](https://github.com/zhu1090093659/dsh-community-plugins/pull/343)，`id: "sanmu-skills"`，分类 `knowledge / reading`），其官方 Discover 索引按精确 `<npm>@<version>` 安装，**不会自动抓取 npm 新版本**。
   - 收录合并后，**每次对外发布新版本均须向 `zhu1090093659/dsh-community-plugins` 提交单条目版本更新 PR**（将 `version` 更新为新 SemVer），并严格遵守其规范：仅改该条目、保持按 `id` 升序、UTF-8 + LF、Conventional Commit 无 emoji，且本地通过 `node scripts/community-index.cjs` 与 `node --test scripts/community-index.test.mjs`。
6. **仓库自带 DeepSeek 市场索引**：确认 `distribution/deepseek/index.json`（Format 1）已通过两阶段提交锁定到本次源码 40 位 SHA。
7. **远端 CI 与本地维护记录**：核验 GitHub Actions（`Distribution packages`、`Offline regression tests`、`Publish npm package (OIDC)`）全部绿灯，并在本仓库记录资产校验与各市场同步状态。

### 8. 国内分发与社区收录历史

以下记录按历次真实发布回执维护。核验新版本时分别查社区目录、实际安装源和发布回执，避免把旧包当作最新版。

| 渠道 | 实测记录 | 后续核验 |
| --- | --- | --- |
| DeepSeek 社区目录 (`awesome-dsh-plugin` / `dshmarket.com` / `dsh-plugin-catalog`) | [社区目录 PR #11139](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/11139) 已合并（`data/plugins/luffysolution-svg__sanmu-skills.yml`）。`v1.12.0` 起已消除产物明文 `http://arxiv.org/` 告警并将 `engines.dsh` 放宽至 `<0.5.0-0`；commit `c1adac7` 已在仓库根新增 `screenshots.json`（6 张工作台截图，实测均 200） | `scripts/probe-npm.mjs` 与 `scripts/probe-screenshots.mjs` 会按 `package.json` 仓库反链及 `screenshots.json` 自动同步版本、下载量与截图（无需额外改 YAML）；发版后核查 `dsh-plugin-catalog` 与 `awesome-dsh-plugin.com/index.json` 刷新 |
| DSH 创意工坊 (`dsh-market.com` / `zhu1090093659/dsh-community-plugins`) | `2026-12-27 UTC` 已提交收录 [PR #343](https://github.com/zhu1090093659/dsh-community-plugins/pull/343)（`community.json` 新增 `sanmu-skills`，绑定 `npm: "sanmu-skills"`、已随发版同步至 `version: "1.12.2"`，分类 `knowledge / reading`，本地 21/21 门禁测试通过，当前待维护者审核与批准 CI） | 合并上架后，每次发新版本须同步提单条目 PR 更新 `community.json` 中的精确 `version`（该市场不自动拉取 npm 新版） |
| 中国大陆 npm 镜像 (`registry.npmmirror.com`) | `2026-12-27 UTC` `v1.12.2` 经 `PUT /sanmu-skills/sync` 即时同步至 `dist-tags.latest: "1.12.2"`（`shasum: 13c63bae4f100aa6daa152cbe8edeb82962fe5f9`，与官方源一致），`cdn.npmmirror.com` 499ms 拉取完成（1,084,786 字节）；`scripts/runtime.mjs` 已内置 PyPI（清华/阿里源）与 npmmirror 自动回退 | 每次发版后与 `registry.npmjs.org` 一并核验 `dist-tags.latest` 与 tarball；若滞后或卡占位版则 `PUT /sanmu-skills/sync` 触发刷新 |
| 广州 COS | `v1.10.3` 的 `sanmu-skills-1.10.3.tgz` 原包共 833509 字节。匿名下载返回 200，SHA-256 为 `b7a169d464e4f148a7fc0cea71a1f3a171a876d148da0349edb58517119b54cc`，与当时的 GitHub 原包一致 | 当时采用公开读、独立版本路径和不可变缓存，未开启 CDN 或全球加速。新版本另建对象，先确认流量预算与告警。原始地址和操作记录保留在本机私有备份 |
| npm 官方源 (`sanmu-skills`) | `2026-12-27 UTC` 经 Web Auth 2FA 首次发布 `1.12.0` 并完成 Trusted Publisher 绑定；同日 `v1.12.1`（`5c776cf` / `140fc93`，[OIDC Run #52059651700](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52059651700)，`logIndex=4595526358`）与 `v1.12.2`（源码 `ec76f21`，索引 `812f763`，[OIDC Run #52067964793](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52067964793)，`logIndex=4595629826`）均由 GitHub Release 自动零手动 2FA 发布成功，Registry Packument 写入完整 `README.md`（8,134 字符，119 文件，`shasum: 13c63bae4f100aa6daa152cbe8edeb82962fe5f9`，SLSA v1 Provenance） | 后续发版无需手动 `npm publish` 或创建 Bypass-2FA Token；创建 GitHub Release 后核验 `Publish npm package (OIDC)` 绿灯及 `https://registry.npmjs.org/sanmu-skills` 的 `dist-tags.latest`、`readmeFilename` 与 `attestations` |

---

## 五、开发维护约束与避坑红线

1. **绝对禁止污染知识库根目录**：
   - 严禁在 `F:\个人知识库\` 根目录下创建 `plugins/` 或 `dist/` 目录。
   - 临时构建、测试夹具和诊断日志放在当前仓库的 `dist/`。本地私有资料放在已排除的 `.local/`。
2. **严禁破坏用户现有可用环境**：
   - 用户已有的 ZCode 本地插件配置、凭证和运行数据属于受保护财产，任何调试或更新不得无故清空或破坏。
   - 不随意修改已保存的 API Key（SciVerse、AI4Scholar、MinerU 等），凭证脱敏展示与传输。
3. **绝不冒称未发生的发布状态**：
   - 生成了 npm `.tgz` 不等于在 npm 公共 Registry 上发布了包（npm 需独立账号发布）。
   - GitHub 仓库自建市场（`.claude-plugin/marketplace.json`）不等于进入 Anthropic / OpenAI 官方审核目录。
   - SkillHub CLI 上传返回 `pending_review` 不等于已上架生效。
4. **测试与真实执行分离**：
   - 单元测试与 mock 回归不代替真实桌面端验证；真实界面验证后须恢复用户的原主题与字体偏好。
   - 测试用本地 PDF 转换使用 `local_fast` 原生引擎，不得随意消耗用户的云端 MinerU Token。
5. **保持文档与实现的双向维护**：
   - 本记忆文档随维护仓库更新，通过 Git 提交同步至远端。各 Harness 的本地入口（`AGENTS.md`、`MEMORY.md`）应保持轻量索引，统一引用本文档。
