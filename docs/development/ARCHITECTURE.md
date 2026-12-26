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
| 工具 API | `scripts/mcp-server.mjs` 的 `TOOLS`、`handleRequest`，完整包组合 `zotero_library` | 工具名、输入类型、结果、可见性和错误信封是外部契约。避免将面板完整数据写入模型上下文 | MCP 夹具、真实宿主、归档的 24 项工具 |
| 身份与通信 | DSH 的 apply/客户端、浏览器 `startPanelServer`、Pi `session_start`、各宿主清单 | 宿主策略、浏览器同源会话和 Zotero 本机写授权互不替代。模型上下文一次消费，拒绝后不重放写入 | harnesses、隔离真实 DSH |
| 页面与视觉 | `assets/panel.html`，`callTool`、`updatePanelData`、各 render 函数。先读 [DESIGN.md](../../DESIGN.md) | 保持独立 HTML。宿主只处理挂载与桥接，界面不直读插件数据目录 | 面板行为测试、Chromium、[截图记录](workbench/README.md) |
| 构建与发布 | `distribution/manifest.json` 定版本与渠道，`distribution/build.py` 校验及装配，`distribution/deepseek/generate_index.py` 固定提交 | 不复制私有目录。根包与独立壳的包名不同，SkillHub 与 WorkBuddy 的文件和头部约束不同 | 分发测试、校验和、解压验证 |

## 状态所有权与数据流

| 状态 | 所有者及生命周期 | 允许的交接 |
| --- | --- | --- |
| 会话、目录、身份、取消 | 宿主持有 Agent 和工作目录。DSH 按提交目录检查队列和策略等待，Codex 请求作用域及后台作业独立 | 子进程用本次环境和绝对路径。不得把一次请求的工作区写回全局 |
| 配置 | `CHANNELS` 负责 MCP 公开字段、别名、清洗和来源。平台设置、环境与面板文件有明确优先级 | 浏览器只接收掩码、来源、门户和设置，输入草稿留在当前页面。独立运行时与面板映射由真实调用测试核对 |
| 导航 | `state.json` 的 lastRunId 与 runNavHistory 是持久主导航。recentRuns 是目录投影，subRun 是附加结果 | 旧目录无导航键时允许恢复。显式清空不提升子查询。失败批次保留诊断，不自动进入导航。面板前进、后退栈只在当前视图有效 |
| 论文与缓存 | Python 写入批次、请求审计和清单。MCP 以文件签名复用摘要，锁内修改收藏、证据和原位分区回填 | 读时叠加本地文件、Zotero 和证据。分区回写前校验原始字节，外部查询返回后重新检查。旧 evidence 字段继续兼容 |
| 面板暂态 | `state` 管理活动页、选中项、关键词、摘要展开、草稿与图谱视角。detailReturn 保存返回位置 | 选择器由状态派生。结果重绘按论文键恢复焦点。RPC 队列、计时器、观察器和动画由页面关闭逻辑回收 |
| 文档任务 | MCP 管理任务元数据、存活集合与预览进程。Python 管理 OCR 工作目录、校验报告、缓存与成品 | UI 只轮询、发命令和展示进度。单进程删除不能移除活动任务，预览按请求工作区解析路径 |
| 诊断、重试与观测 | 来源 Client 保存本次请求审计，RequestBudget 约束尝试和等待，限速器按来源与凭证摘要协调 | 保留部分成功和各来源计费语义。stdout 只传协议，诊断及错误做脱敏，不能把真实凭证放入测试快照 |

## 重复实现、技术选型与并行约束

- 已消除的平行路径包括 Serper 转发、两处 Markdown 识别依赖环、重复年份预检与退避预算、MCP 队列和检索收尾、文档执行登记、设置行与过滤计数、各宿主的手工镜像及版本同步。每批证据见对应决策。
- 有意保留的差异包括无运行时的单文件 MCP、CLI 启动前配置解析、JS 与 Python 数学检查、两代 DSH 执行签名、面板状态与模型摘要、历史搜索脚本路径和固定名 TGZ。分别有单文件导入、单技能离线运行、宿主版本、上下文大小或分发调用方。
- Web 样式用原生 CSS 变量，工作台 JS 不依赖宿主 React。开发检查才需要 Playwright。Python 共用标准库 AST 和 unittest。Node 使用内置测试器和模块解析钩子。启动导入检查不覆盖所有条件动态导入，运行期路由再由宿主测试及归档测试约束。
- 并行时按表分配入口。不同来源可以各自提交。共用的 MCP 注册、面板 DOM 或版本字段由一位集成者收口，避免多方同时改镜像。涉及运行文件清单时先暂存新增路径，再做完整构建。保留文件自身 LF 或 CRLF。
