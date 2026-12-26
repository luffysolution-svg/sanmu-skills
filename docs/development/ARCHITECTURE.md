# 并行开发地图

先读[项目记忆](PROJECT_MEMORY.md)。本页说明一次改动落在哪里、谁拥有状态、哪些文件需要在集成阶段生成。决策与未决工作见[治理记录](GOVERNANCE.md)。外部消费者以协议和归档中的路径为准。

## 调用图

实线为同一进程或页面的调用，虚线为 RPC、进程或文件交接。DSH 主机的工具服务由宿主提供，技能可以独立分发。三项技能不互相导入。

```mermaid
flowchart TD
  D[DSH 会话与右栏] --> C[dsh-client.js]
  C -. sanmuWorkbench/request .-> H[dsh-plugin.mjs]
  H --> P[宿主策略与 MCP 客户端]
  P -. stdio .-> M[mcp-server.mjs]
  Z[ZCode sanmu] -. stdio .-> M
  A[Claude / Codex / Pi] -.-> L[sanmu.mjs]
  L --> R[runtime.mjs]
  L --> M
  L --> B[panel-server.mjs]
  M --> B
  B -. 隔离 worker .-> W[子进程 CLI mcp]
  W -. stdio .-> M
  M --> R
  M --> T[zotero-tools.mjs]
  U[assets/panel.html] -. postMessage .-> C
  U -. MCP App .-> Z
  U -. 浏览器桥 .-> B
  L -. CLI .-> S[paper_search / fetch_pdf]
  L -. CLI .-> F[doc2md]
  L -. CLI .-> E[paper-reader]
  M -. Python .-> S
  M -. Python .-> F
  S -. 论文与附件 .-> F
  F -. Markdown / chunks.jsonl .-> E
```

浏览器回到 MCP 的路径跨进程，worker 设置 `SANMU_PANEL_WORKER=1` 阻止递归开窗。DSH 和 ZCode 复用宿主通道。挂载、认证、字体与会话取消细节见 [DSH](DSH.md)。进程、存储和错误契约见 [Node](NODE_BOUNDARIES.md)，脚本入口、依赖边及外部服务策略见 [Python](PYTHON_BOUNDARIES.md)。

## 任务分配与事实来源

| 任务 | 修改入口和稳定接口 | 不能顺手修改的边界 | 检查 |
| --- | --- | --- | --- |
| 学术检索、DOI、引文、补搜、下载 | `skills/sanmu-paper-search/scripts/`，`paper_search.py` 分派，`_core` 定义论文记录、批次产物与校验，来源适配器实现请求 | 宿主禁止重写来源规则。浏览器 PDF 认领与网络下载有不同的证据要求 | search 单测、MCP 搜索夹具 |
| 解析与校验 | `skills/sanmu-doc2md/scripts/`，构建 CLI、来源页、修订和报告 | 保留现有用户输出。公式扫描与 KaTeX 渲染分工 | doc2md 自测、归档冒烟 |
| 精读与证据 | `skills/sanmu-paper-reader/scripts/`，证据、专题、SI、裁图 CLI | 从文件交接，禁止导入兄弟技能 | reader 单测、依赖 AST |
| 工具 API | `src/shared/` + `src/mcp/`（27 个无环分层模块），经 `python distribution/build.py sync-bundles` 确定性装配为单文件 `scripts/mcp-server.mjs`；完整包组合 `zotero_library` | 工具名、输入类型、结果、可见性和错误信封是外部契约。单文件产物不依赖 `src/` 目录，构建产物严禁打入 `src/` | `tests/mcp/*.mjs`、MCP 夹具、真实宿主、归档的 24 项工具 |
| 身份与通信 | DSH 的 apply/客户端、浏览器 `startPanelServer`、Pi `session_start`、各宿主清单 | 宿主策略、浏览器同源会话和 Zotero 本机写授权互不替代。模型上下文一次消费，拒绝后不重放写入 | harnesses、隔离真实 DSH |
| 页面与视觉 | `src/panel/`（`template.html`、`styles/`、`js/`、`modules/`）共享 `src/shared/contracts.mjs` 与 `src/shared/panel-model.mjs`，经 `sync-bundles` 装配为单文件 `assets/panel.html`。先读 [DESIGN.md](../../DESIGN.md) | 保持独立离线 HTML 单文件分发。宿主只处理挂载与桥接，界面不直读插件数据目录；禁止全局 DOM 补丁与原生 `confirm()` | 面板行为测试、`check_design.py`、`check_layout.py`、`check_visual_regression.py`、[截图记录](workbench/README.md) |
| 构建与发布 | `distribution/manifest.json` 定版本与渠道，`distribution/assemble.py` 装配单文件，`distribution/build.py` 校验及打包，`distribution/deepseek/generate_index.py` 固定提交 | 不复制私有目录，不将 `src/` 纳入归档。根包与独立壳的包名不同，SkillHub 与 WorkBuddy 的文件和头部约束不同 | `tests/architecture/check_architecture.py`、分发测试、校验和、解压验证 |

## 状态所有权与数据流

| 状态 | 所有者及生命周期 | 允许的交接 |
| --- | --- | --- |
| 会话、目录、身份、取消 | 宿主持有 Agent 和工作目录。DSH 按提交目录检查队列和策略等待，Codex 请求作用域及后台作业独立 | 子进程用本次环境和绝对路径。不得把一次请求的工作区写回全局 |
| 配置 | `src/shared/contracts.mjs` 的 `CONFIG_GROUPS`/`CHANNELS` 是 MCP 与面板的唯一配置与凭证契约源，与 `runtime.mjs`、`dsh-plugin.mjs` 由架构守卫对齐 | 浏览器只接收掩码、来源、门户和设置，输入草稿留在当前页面。`config.json` 写入前保留 `.bak` 备份 |
| 导航与检索路径 | `state.json` 的 `lastRunId`、`runNavHistory` 与 `runLineage` 分别持久化主导航和可证明的分支谱系；`recentRuns` 是目录投影，`subRun` 是附加结果 | 旧目录无导航键时允许恢复。显式清空不提升子查询。删除批次按子关系剪枝且不重连孙节点。`state.json` 写入前保留 `.bak` 备份 |
| 论文与缓存 | Python 写入批次、请求审计和清单。MCP 以文件签名复用摘要，锁内修改收藏、证据和原位分区回填；`replaceRunFile` 用 `.tx-journal.json` 实现双文件崩溃前滚/回滚恢复 | 读时叠加本地文件、Zotero 和证据。分区回写前校验原始字节，外部查询返回后重新检查。旧 evidence 字段继续兼容 |
| 面板暂态与局部渲染 | `state` 管理活动页、选中项、关键词、摘要展开、草稿、图谱视角及 `renderStats` 切片签名；`detailReturn` 保存返回位置 | `updatePanelData` 按切片签名仅重绘变更视图；抽象展开与全选复选框原位更新。RPC 队列、计时器、观察器和动画由页面关闭逻辑回收 |
| 文档任务 | MCP 通过每任务锁、心跳租约 `.job-lease.json` 与跨进程预览登记 `.preview-servers.json` 协调多进程任务与崩溃自动核销。Python 管理 OCR 工作目录、校验报告、缓存与成品 | UI 只轮询、发命令和展示进度。存活租约跨进程阻止并发重建/删除；过期死进程任务自动标记 `failed`/`interrupted` 并保留恢复能力 |
| 诊断、重试与观测 | `src/shared/errors.mjs`（`SanmuError`）统一结构化错误类别同时保留 `execution_failed` 兼容信封。来源 Client 保存审计，RequestBudget 约束尝试和等待 | 保留部分成功和各来源计费语义。stdout 只传协议，诊断及错误做脱敏，不能把真实凭证放入测试快照 |

### 新增边界

- `src/shared/panel-model.mjs` 归一化历史与解析记录。`src/panel/modules/paper-view.mjs` 按显式导入调用评分函数，负责题录、URL、筛选与排序。`workbench.mjs` 管理着色、快捷键判定和双语词表。三者使用 JSDoc 严格类型检查。装配器按依赖顺序封装模块并冻结导出，编号脚本继续处理 DOM 和共享状态。`check_panel_bindings.py` 把编号脚本放在同一个临时函数内，对照实际 ES 模块检查名称、参数和状态访问。临时函数的 document 参数保留动态类型，具体 DOM 类型与交互由浏览器测试覆盖。
- `src/mcp/history-index.mjs` 以文件签名复用题录缓存，查询时合并最新 evidenceMap。`src/mcp/document-preview.mjs` 只读取已完成任务记录的主文档和该输出目录内的本地插图。
- `_sciverse_transport.py` 和 `_ai4scholar_transport.py` 承担凭证与传输，三个 `*_records.py` 承担题录归一化，原适配器保留导入接口。`markdown_figures.py` 承担源文件对齐、原图与表格处理。
- 根目录及 ZCode 各自保留两份运行产物。Git 属性标记生成文件供评审折叠。遇到产物冲突时先解决源文件，重新运行 `sync-bundles` 后检查四个文件，避免手选单侧版本。

## 重复实现、技术选型与并行约束

- 已消除的平行路径包括 MCP 与面板重复的通道/密钥/阶段常量、面板全局 `document.getElementById` 补丁、`_ai4scholar` 中重复的 S2 作者映射、Serper 转发、两处 Markdown 识别依赖环、重复年份预检与退避预算、MCP 队列和检索收尾、文档执行登记、设置行与过滤计数、各宿主的手工镜像及版本同步。每批证据见对应决策。
- 有意保留的差异包括无运行时的单文件 MCP、CLI 启动前配置解析、JS 与 Python 数学检查、两代 DSH 执行签名、面板状态与模型摘要、历史搜索脚本路径和固定名 TGZ。分别有单文件导入、单技能离线运行、宿主版本、上下文大小或分发调用方。
- 自动化治理守卫包括 `tests/architecture/check_architecture.py`（检查单文件与镜像零漂移、ESM 与 Python 无环分层、模块与函数行数预算、跨文件凭证契约一致及禁止模式）和 `tests/zcode-paper-search/check_visual_regression.py`（基于 13 视口基线度量与可选像素差异回归）。
- 并行时按模块化入口分配：`src/mcp/*` 与 `src/mcp/tools/*` 按域隔离，`src/panel/styles/*` 与 `src/panel/js/*` 按编号切片隔离，`skills/*` 按独立技能隔离。涉及共享契约（`src/shared/contracts.mjs`）、版本号或单文件装配产物时由集成者统一运行 `python distribution/build.py sync-bundles` 收口并提交，保留产物原有 CRLF。
