# sanmu-skills 开发者与 Agent 工作指引

本项目是 `sanmu-skills`（三木科研技能与工作台合集），包含三项核心科研技能（`sanmu-paper-search`、`sanmu-doc2md`、`sanmu-paper-reader`）、24 个统一 MCP 工具、可移植 CLI 及跨宿主工作台（支持 DeepSeek Harness、ZCode、Claude Code、Codex、Pi、SkillHub）。

无论在哪个 Harness（DeepSeek Harness、ZCode、Claude Code、Codex 等）中开发或维护本项目，必须遵守以下核心约束与发布标准：

---

## 1. 权威记忆与完整技术文档

- 用户文档从 [README](README.md) 进入，操作与排错放在 [使用指南](docs/guide.md)，版本变更记入 [CHANGELOG](CHANGELOG.md)。研发、验收和渠道回执从[维护索引](docs/development/README.md)进入。

- **技术全貌与发布手册**：详细架构、各宿主挂载机制、完整发布清单与历史排错见 [`docs/development/PROJECT_MEMORY.md`](docs/development/PROJECT_MEMORY.md)。
- **开发与发布前必读**：修改核心逻辑或发布新版本前，务必查阅 `PROJECT_MEMORY.md`，它是本项目唯一的跨平台权威记忆。

---

## 2. 核心架构与单源原则 (Single Source of Truth)

- **技能源码单源**：业务逻辑与 Python 核心只维护在 `skills/`，严禁在宿主外壳中分叉实现。
- **页面开发**：新增、修改或复审页面时，先读根目录 [DESIGN.md](DESIGN.md)，按[项目工作台设计 Skill](.agents/skills/workbench-design/SKILL.md) 查证、复用组件、渲染和复测。提交前运行 `python tests/zcode-paper-search/check_design.py`，禁止绕过 Design Tokens。
- **组件复用**：先检查根与外壳 package.json 和现有控件，优先复用已有库。缺少复杂交互时按[项目组件清单](.agents/skills/workbench-design/references/platform.md)核对技术栈、许可、体积和离线限制。引入前说明理由，样式映射到 DESIGN.md，验收键盘、触摸、主题与降低动效。主路径不要常驻版本号、冗余说明、嵌套卡片和低频操作。
- **工作台与 MCP 单源**：模块化源码维护在 `src/shared/`（共享契约与错误）、`src/mcp/`（28 个无环分层模块）与 `src/panel/`（HTML 模板、编号 CSS/JS 切片）。修改 `src/` 后运行 `python distribution/build.py sync-bundles` 生成单文件 `scripts/mcp-server.mjs`、`assets/panel.html` 及 ZCode 外壳镜像并一并提交；严禁绕过 `src/` 直接手改装配产物，构建只校验与分发且不打包 `src/`。
- **DeepSeek Harness 原生 1:1 对齐机制**：
  - Host 适配器：`distribution/zcode/sanmu-paper-search/scripts/dsh-plugin.mjs`。
  - Client 适配器：`scripts/dsh-client.js`（独立外壳为 `distribution/zcode/sanmu-paper-search/scripts/dsh-client.js`）。
  - 通过既有认证连接的 `sanmuWorkbench/request` RPC 提供 HTML，由原生 React 容器以 `iframe srcDoc` 呈现，不启动额外 HTTP 服务/端口；原只读路由保留兼容。
  - 面板工具调用走上述 RPC 和宿主工具接口（按能力选用批量或旧版单次签名），经过会话策略流水线并绑定工作区，不写入聊天日志；会话消息通过受控 `postMessage` 提交到当前会话；主题与字体从 `document.body` 自动同步。
  - 必须保持旧的 `dsh-plugin-sanmu-sidebar` 处于禁用状态。
- **ZCode 挂载机制**：通过 `.zcode-plugin/plugin.json` 挂载 `ui://sanmu-paper-search/panel.html`，MCP Server 键名严格保持单一 `sanmu`。用户现有 ZCode 插件缓存与配置严禁破坏。

---

## 3. 测试与发布

- 测试从仓库根运行。完整命令与顺序见[项目记忆第四节](docs/development/PROJECT_MEMORY.md)。日常至少跑 `python distribution/build.py check`、`python tests/architecture/check_architecture.py` 和本次涉及的套件。新增运行文件先纳入 Git，再构建。修改宿主时检查[隔离安装测试](tests/harnesses/test_marketplace_hosts.py)及 [DSH 矩阵](docs/development/DSH.md)。
- 修改版本只改 `distribution/manifest.json` 的 `version`，执行 `python distribution/build.py sync-versions`。正式发版用 `build --flat`，核对 8 个文件（5 ZIP、2 TGZ、SHA256SUMS）。先提交源码，按完整 SHA 生成 DeepSeek 索引并单独提交。按发布手册原子推送分支与注解标签，创建 GitHub Release 上传 8 项资产后回下载验证哈希及远端 CI。发布 GitHub Release 会自动触发 `.github/workflows/publish-npm.yml` 通过 **npm Trusted Publishing（GitHub Actions OIDC，免 Token、免手动 2FA）** 解压洁净目录发布（写入网页端 `README.md` 并附带 SLSA v1 Provenance），发版后须联动核验 **DeepSeek Harness 全生态分发平台**：`https://registry.npmjs.org/sanmu-skills`、`https://registry.npmmirror.com/sanmu-skills`（国内镜像 `dist-tags.latest` 与 tarball，必要时触发 `/sync`）、`awesome-dsh-plugin` / `dshmarket.com` / `dsh-plugin-catalog`（自动探测 `package.json` 与仓库根 `screenshots.json`）以及 `dsh-market.com` 创意工坊（`zhu1090093659/dsh-community-plugins` 的 `community.json` 精确 `version` 同步 PR）。未经授权不对外发布。

## 4. 红线约束

- **禁止污染知识库根目录**：严禁在 `F:\个人知识库\` 根目录创建 `plugins/` 或 `dist/`。
- **保护用户现有配置**：调试与测试绝不擅自清空或降级用户本地的 ZCode 插件缓存、用户配置或 API 凭证。
- **客观陈述发布状态**：未发布的 npm 包、未进入的官方审核市场不作虚假声称。
