# Node 执行边界与治理记录

宿主约束及发布流程以 [项目记忆](PROJECT_MEMORY.md) 为准。本页只记录 Node 层的调用契约、状态归属和变更证据。表中入口位于根目录的 `scripts/`。MCP 单文件来自 `src/mcp/` 与 `src/shared/`，修改后运行 `python distribution/build.py sync-bundles`。外壳由 `python distribution/build.py sync-shell` 同步，独立 ZCode ZIP 另由构建器装配共享运行时。

## 入口及依赖方向

| 入口 | 对外契约与下游 | 写操作的归属 |
| --- | --- | --- |
| `sanmu.mjs` | `main(argv)` 解析 CLI，调用 `runtime.mjs` 检查或安装依赖，启动 Python、工作台或 stdio | 只选择入口、运行目录、环境与退出码 |
| `runtime.mjs` | `resolveRuntimePaths`、`resolveConfigEnvironment`、`resolvePythonRuntime`、`inspectRuntime`、`ensureRuntime`、`runProcess` | 私有 venv、KaTeX、安装锁及 ready 标记。解释器探测缓存按启动参数、路径和文件签名区分 |
| `panel-server.mjs` | `startPanelServer` 仅用于浏览器工作台，调用独立的 stdio 子进程。启动链接换取同源会话后，转发 MCP 请求 | 每个实例持有连接、消息上下文与会话，进程信号共用关闭逻辑 |
| `mcp-server.mjs` | `startStdio` 逐行解析 JSON-RPC，`handleRequest` 处理协商、资源与工具。`TOOLS` 定义公开的输入、可见性和行为。文献检索交给技能脚本，文档任务调用 doc2md | 输入校验、队列、工作区、面板投影、脱敏、文件事务及子进程生命周期 |
| `zotero-tools.mjs` | `executeZoteroLibrary` 接收目标服务、授权回调和可替换的 fetch。MCP 保留论文导入和撤销的业务语义 | 先读版本再请求授权，写后核验。MCP 拥有本机授权记录、导入快照和缓存失效 |

浏览器进程链为 `CLI panel → panel-server → CLI mcp → MCP` 或 `MCP open_panel → panel-server → CLI mcp → MCP`。子进程有 `SANMU_PANEL_WORKER=1`，不会递归打开工作台。DSH 和 ZCode 原生侧栏不启动这条浏览器链。Node 模块之间只单向导入，子进程回到入口属于另一个进程。

## 状态与数据契约

- 插件数据目录由宿主启动配置选择。`config.json` 存工作台配置，`state.json` 存收藏、证据、历史导航、导出与 Zotero 导入快照。跨进程修改通过文件锁、重新读取和原子替换。损坏数据应保留并报错。旧字段 `evidence` 与 `evidenceMap` 兼容读写。
- `runs/<id>/` 存 Python 批次、论文和校验清单。批次摘要缓存依赖文件签名。`doc2md-jobs/<id>/` 存任务状态，后台执行对象与预览进程只在发起进程内跟踪。Zotero 探测是短时缓存，凭证及文件在持久层单独保存。
- `tools/call` 的未知工具用 JSON-RPC 错误返回，工具失败保留 `isError` 和 `structuredContent.error`。Python 失败可附带 `runId` 和 `exitCode`，有可用结果的 partial 批次允许继续。stdio 的 stdout 只输出协议，运行时安装日志走 stderr 并脱敏。重试逻辑归各提供方，协议层不重放有副作用的调用。

## 决策 N1 · 请求作用域与单一执行队列

基线在同一 stdio 进程先后发送带 Codex 工作区元数据和不带元数据的请求，后者继承了前者的目录。打开空面板还会创建导出目录。两个问题均有先失败后通过的测试。

仅在请求返回后重置全局变量会让尚未结束的异步文档任务读错目录。向所有领域函数传入上下文需要大量无关参数。最终在统一执行队列内用 Node 内置 `AsyncLocalStorage` 绑定工作区及脚本和 KaTeX 的路径缓存。显式 `SANMU_WORKSPACE_ROOT` 优先，缺失或无效元数据回到启动工作区。路径解析和创建目录分开，仅实际保存或显式打开自定义目录时创建，查询 PDF 索引不写入工作区。

`tools/call`、`_set_paper_note_tags` 与 `_claim_browser_pdf` 共用 `handleToolRequest` 的排队、作用域、结果和错误处理。旧批注请求只转换参数名和回执，写入走 `manage_basket`。旧 PDF 入口仍接收未包装参数，执行同一 `claimBrowserPdf`。移除统一入口会让三个调用方各自维护失败恢复、绑定及脱敏。

验证使用 `node --test tests/harnesses/test_runtime.mjs tests/harnesses/test_panel_server.mjs tests/harnesses/test_zotero_tools.mjs tests/zcode-paper-search/test_mcp_server.mjs`。隔离目录按 CI 安装声明的 KaTeX 后，基线 50 项通过，迁移后 52 项通过。新增覆盖目录切换、相对读取、无效元数据、失败后排队、私有方法回执与脱敏。

## 决策 N2 · 检索批次生命周期

14 个生成批次的调用点原来分别拼接 easyScholar 参数、启动 Python、判定批次有效性并维护导航。统一为 `runSearchBundle(args, outDir, fallback, options)`，由调用方明示分区能力和特殊超时。`completeRun` 负责主批次导航、保留当前视图的子批次、Zotero 匹配与摘要。合并、对比和多源检索共享该路径。OA 回填与导航继续在同一个存储事务内完成。

保留有意的差异。期刊分区就地丰富原批次，不产生子批次回执。积分查询保持当前视图。作者候选、生成文件、SI 和 SciVerse 资料由各工具追加。下载与认领 PDF 只产生获取记录，不能套用要求 `run.json` 的检索契约。

`replaceRunFile` 统一刷新既有校验清单中的哈希及大小。覆盖原批次的 `papers.json` 要求先有有效条目，导出资料允许旧批次无清单。有效清单写入失败会向调用者报告。数据文件与清单各自原子替换，两次写入之间的进程中断仍需独立的恢复方案。

新增表驱动测试在迁移前后核对七种子批次、积分查询、部分成功与失败、主批次合并对比、分区开关及导出哈希。Node 相关测试 53 项通过。

## 决策 N3 · 通道与凭证生命周期

MCP 的 `CHANNELS` 为九个通道定义公开状态键、配置字段、历史名称、环境别名、门户和清洗例外。`save_config` 的类型、清除白名单、密钥脱敏范围、来源和子进程环境都从此表生成。解析顺序为面板、宿主用户配置、系统环境，保留独立邮箱、S2 代理、SciVerse 本地回退和 MinerU 旧字段。脱敏排序在每次响应中只做一次。

`runtime.mjs` 仍拥有不加载 MCP 的 CLI 环境解析。裸拷贝 `mcp-server.mjs` 的旧启动方式有独立测试，直接强制导入运行时会破坏它，反向从 CLI 导入 MCP 会让普通命令启动时触碰用户数据。保留两种载入能力，以契约测试将 CLI 解析结果和独立 MCP 传给离线 Python 夹具的环境逐项核对。前端字段的渲染与交互归 `assets/panel.html` 的 `API_FIELDS`。契约测试执行真实面板脚本，逐项核对九个字段、`tools/list` 类型、配置状态键和门户 URL，同时锁定服务端保留的 `mineruApiKey` 别名。删除裸脚本支持、将配置迁入必选的共享模块，需先明确宿主最低交付要求。

另有一项实际行为修复。`sanmu panel` 原先把面板存储值提前写入长驻子进程的启动环境，因此删除面板密钥后仍显示来源 `systemEnv`。现在只有直接执行技能脚本时才将存储配置展开为临时环境，工作台每次请求重新读取配置，`doctor` 在检查阶段读取，`setup` 无需额外继承面板设置。新的 CLI 子进程测试从真实启动链接进入，使用临时配置清除测试密钥，先复现来源错误，再验证恢复为 `none`。MCP 与相关 Node 测试 54 项通过，新增清除测试后面板及运行时测试 13 项通过。

## 决策 N4 · 后台文档任务和 PDF 状态

`launchDoc2mdJob` 统一新建、恢复和重新装配的执行登记、预检等待及清理。调用方只查询活动任务 ID，改用集合。同步等待最终结果，异步模式沿用 1.2 秒的快速失败窗口，超时后由任务元数据提供进度。正常完成或失败都会清理登记和计时器。删除这层会使新建和恢复各自处理异常、超时及登记清理。

旧逻辑的批量清理跳过运行中记录，单条删除却能移除后台进程正在使用的工作目录，写回状态时记录再次出现。临时 Python 夹具先复现，再验证重复恢复、批量清理、拒绝单条删除、失败后重建和最后的删除。保护范围是同一 MCP 进程，跨宿主并发管理同一文档任务还需设计可恢复的任务锁。

`linkSavedPdf` 统一浏览器认领和 OA 下载时的进度、文件路径及收藏更新，保留已精读状态。两种来源的候选筛选、文件复制和回执仍各自处理。文档完成时，证据与收藏复用同一组 Markdown 路径及任务字段。相关 Node 与 MCP 离线测试 56 项通过。

## 复审修正 · 每次请求重建文档环境

两个工作区各自提供 KaTeX，连续准备四次时，旧版子进程的私有 Python 路径出现次数依次为 1、2、3、4。原因为把上次已合成的子进程环境作为下次的安装输入。`prepareDocumentRuntime` 改从宿主环境和当前工作区开始，准备结果只保留在本请求及其异步作业中。解释器探测缓存仍由 `runtime.mjs` 管理，组装 PATH 时去掉重复的私有解释器目录。回归用真实 Python 子进程检查工作区、KaTeX 与宿主模块路径，四次调用的私有路径均只出现一次。

## 复审修正 · 工作区相对的外部文件

`manage_runs merge` 将 Zotero 导出路径解析为当前请求中的绝对路径。新建教材任务把章节来源的绝对路径存入任务元数据，在别的工作区重建也沿用原来源。旧任务的相对章节路径与本次重建覆盖项都按请求工作区解析，研究论文和教材的修订 JSON 保持一次性覆盖语义。跨目录夹具先复现 Python 收到相对 Zotero 文件名，再验证合并实参、章节持久化、旧记录、跨工作区覆盖及两种修订参数。

## 复审修正 · 主导航与分区写回

历史目录包含主批次、失败诊断与侧查询。工作台以持久导航为准。旧目录缺少 lastRunId 时可以恢复有效历史，已显式为 null 时保持空白。首次侧查询会记录之前的主批次或空值。删除当前批次只回退到主导航历史。手动加载仍能查看历史目录。

分区回填先核对目标条目的唯一性、字节数和 SHA-256。异步请求结束后在清单锁内重读目标与清单，比对初始摘要，再逐文件原子替换。现有测试模拟查询期间另一写入方连同清单一起更新，旧响应被拒绝，用户数据保持不变。这不能消除两次文件替换之间进程崩溃的窗口。新生成的导出批次仍允许早期无清单格式。

KaTeX 的启动、状态和按路径停止复用同一工作区定位。指定的任务缺少输出时不能扩大为停止所有预览。用真实临时文稿通过相对目录停止，再用任务 ID 确认同一实例已退出。

脚本和 KaTeX 的回退目录统一由 `doc2mdFallbackDirs` 定义，保留源码独立壳、当前工作区及用户级标准技能安装位置。优先使用选定包内的文档技能和依赖，移除个人维护副克隆约定。启动导入方向与私人路径回归见 [Node 边界测试](../../tests/harnesses/test_boundaries.mjs)。

## 决策 N5 · 模块化源码与单文件确定性装配

原 `scripts/mcp-server.mjs`（~8,500 行）与 `assets/panel.html`（~9,960 行）在单文件中混合了共享契约、持久化、领域业务、工具注册、样式与交互脚本，不利于并行修改和审阅。重构后建立模块化源码层：

- `src/shared/contracts.mjs` 统一维护版本、面板 URI、阶段标签、默认设置、9 通道配置元数据（`CONFIG_GROUPS`/`API_FIELDS`/`CHANNELS`）与脱敏/清洗函数；通过 `@browser-shared-start` / `@browser-shared-end` 标记同时供给 MCP 服务端与面板浏览器端。
- `src/shared/errors.mjs` 提供 `SanmuError`、`ERROR_CODES` 与 `formatMcpErrorEnvelope`，在保持旧契约 `code: "execution_failed"` 兼容的前提下补充 `kind`、`retryable`、`runId`、`exitCode` 和 `details`。
- `src/mcp/` 将服务端按无环有向分层拆分为 25 个独立 ES 模块（基础上下文/存储/配置/状态/身份 → Python 执行器/PDF/Zotero/富集/批次/图谱/文档任务 → 面板投影/动作/校验/协议/入口，以及 `src/mcp/tools/` 6 个工具注册模块）。
- `distribution/assemble.py` 以零第三方依赖、按 POSIX 路径字典序稳定拓扑排序的方式将 `src/` 确定性装配为单文件 `scripts/mcp-server.mjs` 与 `assets/panel.html`（保留 CRLF），由 `python distribution/build.py sync-bundles` 同步单文件产物及 ZCode 外壳镜像。`distribution/build.py check` 和 `tests/architecture/check_architecture.py` 强制校验零漂移，且打包列表严格排除 `src/` 目录，维持 113 个运行时文件预算不变。

## 决策 N6 · 跨进程文档租约、双文件 WAL 恢复与持久检索路径

- **跨进程 `doc2md` 任务租约与崩溃核销**（`src/mcp/doc2md-jobs.mjs`、`src/mcp/doc2md-runner.mjs`）：每个文档任务目录采用独立文件锁与心跳续期租约 `.job-lease.json`（TTL 30s、心跳 5s）。另一进程尝试 `resume`/`rebuild`/`delete`/`clear_all` 存活任务时被 `ERROR_CODES.JOB_ACTIVE` 拒绝；若持有进程已退出且租约失效，`reconcileStaleDoc2mdJob` 自动将陈旧 `running` 状态核销为 `status: "failed"`、`phase: "interrupted"`、`progress.canResume: true` 并清理陈旧租约。KaTeX 预览服务登记持久化至 `DOC2MD_JOBS_DIR/.preview-servers.json`，支持跨进程查询、按目录/任务停止与失活条目自动清理。
- **批次双文件 WAL 崩溃恢复**（`src/mcp/python-runner.mjs`、`src/mcp/runs.mjs`）：`replaceRunFile` 在清单锁内先将目标文件和更新后的 `manifest.json` 暂存为 `.tx-next`，落盘带 `prevSha256`/`nextSha256`/`pid`/`host` 的 `.tx-journal.json`，顺序原子替换目标文件与清单后删除日志。`loadRunBundle` 与后续写入前自动调用 `recoverRunTransaction`：目标摘要已匹配 `nextSha256` 则前滚补完清单，否则安全回滚并清理残留暂存文件。同时 `storage.mjs` 为跨主机锁引入 `FOREIGN_LOCK_TTL_MS`，`state.json` 与 `config.json` 写入前均保留 `.bak` 备份以利损坏恢复提示。
- **持久化检索路径谱系**（`src/mcp/state.mjs`、`src/mcp/panel-state.mjs`、`src/panel/js/04-bridge-tools.js`、`src/panel/js/15-update.js`）：`state.json` 新增 `runLineage` 字典，在 `explore_related`、`search_author` 与 `search_ai4scholar` 传入可选 `parentRunId`/`originMeta` 时记录可验证来源，并在 `getFullPanelState()` 下发给工作台水合，刷新或重启宿主后检索路径树完整保留；删除或清空批次时仅移除失效节点，不把孙节点错误重连。相关回归见 `tests/mcp/test_shared_and_modules.mjs` 与 `tests/mcp/test_resilience_and_lineage.mjs`。
