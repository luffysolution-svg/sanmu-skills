# sanmu-skills 开发者与 Agent 工作指引

本项目是 `sanmu-skills`（三木科研技能与工作台合集），包含三项核心科研技能（`sanmu-paper-search`、`sanmu-doc2md`、`sanmu-paper-reader`）、24 个统一 MCP 工具、可移植 CLI 及跨宿主工作台（支持 DeepSeek Harness、ZCode、Claude Code、Codex、Pi、SkillHub、WorkBuddy）。

无论在哪个 Harness（DeepSeek Harness、ZCode、Claude Code、Codex 等）中开发或维护本项目，必须遵守以下核心约束与发布标准：

---

## 1. 权威记忆与完整技术文档

- **技术全貌与发布手册**：详细架构、各宿主挂载机制、完整发布清单与历史排错见 [`docs/development/PROJECT_MEMORY.md`](docs/development/PROJECT_MEMORY.md)。
- **开发与发布前必读**：修改核心逻辑或发布新版本前，务必查阅 `PROJECT_MEMORY.md`，它是本项目唯一的跨平台权威记忆。

---

## 2. 核心架构与单源原则 (Single Source of Truth)

- **技能源码单源**：业务逻辑与 Python 核心只维护在 `skills/`，严禁在宿主外壳中分叉实现。
- **页面开发**：新增、修改或复审页面时，先读根目录 [DESIGN.md](DESIGN.md)，按[项目工作台设计 Skill](.agents/skills/workbench-design/SKILL.md) 查证、复用组件、渲染和复测。提交前运行 `python tests/zcode-paper-search/check_design.py`，禁止绕过 Design Tokens。
- **组件复用**：先检查根与外壳 package.json 和现有控件，优先复用已有库。缺少复杂交互时按[项目组件清单](.agents/skills/workbench-design/references/platform.md)核对技术栈、许可、体积和离线限制。引入前说明理由，样式映射到 DESIGN.md，验收键盘、触摸、主题与降低动效。主路径不要常驻版本号、冗余说明、嵌套卡片和低频操作。
- **工作台单源**：完整前端界面只维护在 `assets/panel.html`（8600+ 行无依赖纯 HTML/JS，含力导向图谱、时间轴、批次管理等）；修改共享源后运行 `python distribution/build.py sync-shell` 并提交镜像，构建只校验和分发。
- **DeepSeek Harness 原生 1:1 对齐机制**：
  - Host 适配器：`distribution/zcode/sanmu-paper-search/scripts/dsh-plugin.mjs`。
  - Client 适配器：`scripts/dsh-client.js`（独立外壳为 `distribution/zcode/sanmu-paper-search/scripts/dsh-client.js`）。
  - 通过既有认证连接的 `sanmuWorkbench/request` RPC 提供 HTML，由原生 React 容器以 `iframe srcDoc` 呈现，不启动额外 HTTP 服务/端口；原只读路由保留兼容。
  - 面板工具调用走上述 RPC 和宿主工具接口（按能力选用批量或旧版单次签名），经过会话策略流水线并绑定工作区，不写入聊天日志；会话消息通过受控 `postMessage` 提交到当前会话；主题与字体从 `document.body` 自动同步。
  - 必须保持旧的 `dsh-plugin-sanmu-sidebar` 处于禁用状态。
- **ZCode 挂载机制**：通过 `.zcode-plugin/plugin.json` 挂载 `ui://sanmu-paper-search/panel.html`，MCP Server 键名严格保持单一 `sanmu`。用户现有 ZCode 插件缓存与配置严禁破坏。

---

## 3. 日常开发与测试命令

所有常规测试在仓库根目录下运行（无需启动 GUI）：

```bash
# 1. 静态分发与元数据检查
python distribution/build.py check

# 2. 格式与空白检查（严格保持原有换行风格，不产生无关 diff）
git -c core.whitespace=cr-at-eol diff --check

# 3. 跨宿主与打包回归测试
python -B -m unittest discover -s distribution/tests -v
node --test tests/harnesses/*.mjs
python tests/zcode-paper-search/check_design.py
node --test tests/zcode-paper-search/test_mcp_server.mjs tests/zcode-paper-search/test_panel.mjs

# 4. 技能 Python 离线测试
python -m unittest discover -s tests/sanmu-paper-search -v
python -m unittest discover -s tests/sanmu-paper-reader -v
```

---

## 4. 版本发布严格工作流

1. **版本号对齐**：只修改 `distribution/manifest.json` 的 `version`，执行 `python distribution/build.py sync-versions` 生成渠道版本、运行标识与外壳。检查差异后执行 `check`。市场提交索引在第二阶段单独生成。
2. **Git 跟踪要求**：构建工具**只打包 Git 已跟踪（tracked / staged）的文件**。所有新增文件必须先 `git add`！
3. **正式构建**：
   ```bash
   python distribution/build.py build --out dist/release-<version>-<date>
   ```
   确认产出完整的 11 项发布资产（8 个 ZIP + 2 个内容相同的 TGZ + `SHA256SUMS`）；固定文件名 `sanmu-skills.tgz` 必须随每个 Release 上传供 dshmarket 跟踪。
4. **两阶段提交（固定 DeepSeek 市场索引）**：
   - 第一阶段：`git commit -m "fix/feat: ..."` 提交源码。
   - 第二阶段：运行 `python distribution/deepseek/generate_index.py --commit <刚刚的源码SHA>` 生成索引并单独提交 `chore(dsh): pin v<version> marketplace to verified source`。
5. **打标签与推送**：
   ```bash
   git tag -a v<version> -m "sanmu-skills v<version> release"
   git push --atomic origin main refs/tags/v<version>
   ```
6. **GitHub Release 发布**：平铺上传 11 项资产并附带详细 Release Notes。
7. **发布后验证**：重新下载 Release 资产核对 SHA-256，并检查远端 CI。当前本机维护入口为 `E:\开发\sanmu-skills`，不再维护知识库或用户目录中的副克隆。

---

## 5. 红线约束

- **禁止污染知识库根目录**：严禁在 `F:\个人知识库\` 根目录创建 `plugins/` 或 `dist/`。
- **保护用户现有配置**：调试与测试绝不擅自清空或降级用户本地的 ZCode 插件缓存、用户配置或 API 凭证。
- **客观陈述发布状态**：未发布的 npm 包、未进入的官方审核市场不作虚假声称。
