# 架构治理进度与任务池

基线为 51efa09（本地 origin/main，含 dshmarket 固定文件名）。工作区与未提交的主树相互隔离。按[架构地图](ARCHITECTURE.md)定位修改入口。此处记录工作顺序、证据和待决项。宿主约束以 [项目记忆](PROJECT_MEMORY.md) 为准。

| 批次 | 基线现象和实际调用方 | 验收条件 | 状态 |
| --- | --- | --- | --- |
| 分发 | 根与外壳的面板、MCP、语言和图标同源，客户端有包名差异。构建混用根和外壳，测试还直接读镜像 | 无版本变更的内容漂移也会失败，单命令修复，构建保持只读 | 已过内容漂移和幂等测试 |
| DSH | 桌面侧栏、会话操作、策略调用和只读路由依赖宿主接口 | 0.2/0.3 两代有证据的契约回归，鉴权和工作区隔离保持 | 已通过五套 npm 和一套桌面包内置运行时测试，见 [DSH](DSH.md) |
| 请求 | CLI、浏览器、stdio 与宿主共享 MCP，工作区和排队存在多处处理 | 失败、并发、切换工作区均可恢复 | 已迁移，见 [Node](NODE_BOUNDARIES.md) |
| Python | 函数内导入形成两个环 | 独立技能可用，AST 扫描含局部导入 | 已消环，见 [Python](PYTHON_BOUNDARIES.md) |
| 工作台 | 侧栏和宽屏共用固定双列，字体变量自引用，顶栏动态重建 | 原生控件可用，桌面与侧栏同尺寸复测，无全页溢出 | 已通过面板行为和 Chromium 检查 |

首轮扫描覆盖 217 个跟踪文件，静态分发检查通过，共 113 个运行文件。Node 全集基线（含一个辅助文件）102 通过，三个可选宿主测试跳过。离线测试用临时目录和合成数据，避免连接用户的文库、API 或聊天记录。

## 2026-12-26 首轮本地验收

首轮运行文件对应 `20fe630`，版本仍为 1.10.4。工作树在 Windows 上使用 Node.js 24.24.0、Python 3.13 和 KaTeX 0.19.2。统计按套件去重，DSH 矩阵、手动验收和归档冒烟不再累加。

| 验收项 | 通过 | 跳过 |
| --- | ---: | ---: |
| 分发与归档 | 31 | 0 |
| 跨宿主（注入官方 DSH 0.3.0-rc.5） | 61 | 0 |
| MCP 与面板 | 66 | 0 |
| 检索 | 102 | 1（POSIX） |
| 阅读 | 59 | 0 |
| 文档转换 | 321 | 0 |
| 合计 | 640 | 1 |

- 多轮独立复核均已处理确定的回归，补测见下。官方 DSH 五个 npm 版本及已验签桌面包内置环境各跑过 36 项。桌面环境通过 Electron Node 模式加载，界面改用 Chromium 真实渲染，证据分别见 [DSH](DSH.md) 和[截图](workbench/README.md)。
- 对应分支的本地构建在 `dist/verified-20fe630/`，8 个 ZIP、2 个内容相同的 TGZ 及 SHA256SUMS。10 份归档全部通过哈希核对，固定名 TGZ 是基线提交 51efa09 已经增加的渠道入口。解压全集与 ZCode 包分别通过 24 项工具发现、文档环境检查、合成 PDF 的 local_fast 转换、独立验证和阅读清单生成。
- 仅源码和开发资料纳入 Git。构建、浏览器缓存、解压运行时和测试凭证均未加入发布输入。没有改用户配置，没有合并、推送、打标签或改动 DeepSeek 固定市场索引。

## 待确认

- 如需更改安装器或迁移旧数据，先确定兼容策略。
- 取消 Git 内的外壳镜像会改变源码直接加载和 npm 文件清单，在有替代交付契约前保留已跟踪镜像。

## 决策 01 · 分发镜像

根目录持有共享源，`distribution/build.py` 的 `SHELL_MIRRORS` 只列需要随源码加载的文件。移除镜像会破坏已跟踪路径，构建时静默改写工作树会掩盖错误，因此选择显式 `sync-shell`，让 `check` 和 `build` 校验完整内容。删除这步会把客户端包名转换及多处复制逻辑重新散给维护者。面板行为测试改读根源，归档测试继续读实际外壳。品牌生成器也从脚本位置找根目录。测试先复现只改根 HTML 仍通过的缺口，再验证 HTML、MCP、客户端、语言包和图标的漂移均被拒绝，重复生成无改动。

## 决策 02 · 运行时与请求

保留宿主鉴权、策略和作用域。选择提交前按能力适配一次，避免失败后重放带写入的工具。CLI、MCP 和技能分别负责启动环境、请求作用域和领域语义，保留裸脚本与跨宿主兼容。测试同时覆盖无工作区元数据的下一请求和复用检索客户端的下一批次。详见上表链接。

## 决策 03 · 工作台

独立单页内的状态和宿主传输分开。保留原生组件，复用交互和已有结果详情。新增 React 根或引入运行时打包会改变多个宿主的加载约定。去掉设置页的逐字段副本和重复清单，用 API_FIELDS 驱动显示、输入、配置来源、保存和重置。更新状态不重建设置按钮。PAPER_FILTERS 同时定义数量与命中，关键词只缩小可见行，排除项仍可从全部及已排除访问。设计依据、材质例外与试排值见 [DESIGN.md](../../DESIGN.md)。

项目内设计 Skill 独立于三个发布技能，只放在 `.agents/skills/`。实际渲染从真实 HTML 接收合成 RPC，不需连接宿主账号。行为测试聚焦错误与数据流，浏览器测试聚焦焦点、尺寸和换行，避免手写 DOM 模拟布局。

## 决策 04 · 版本生成

不让离线客户端、裸脚本或单技能运行时反向依赖构建器。只维护 manifest 的 version，显式生成渠道字段和标识。拒绝部分匹配、缺少位置、镜像混用包名和不一致的 DSH 依赖范围。带版本号的用户说明按发布含义编辑，固定提交索引保留两阶段规则。临时仓库验证预发布号、重复同步、不同引号的 loader、无关同名文本和版本后缀。

## 独立复核记录

| 发现 | 处理结果和约束 |
| --- | --- |
| DSH 等待队列或策略时切换工作区 | 记录提交目录，跨异步边界复查，拒绝过期请求并允许主动重试。旧单次、旧批量和新注册表均覆盖 |
| 文档环境跨请求累加，合并、修订、章节和停止预览取错相对目录 | 按请求重建环境，按工作区解析，持久任务固定输入，真实 KaTeX 预览按相对目录停止 |
| 空历史误选侧查询或失败批次，旧清单掩盖被修改的论文 | 分开目录历史与持久导航，锁内复核清单。模拟异步期间另一调用方合法更新文件和清单 |
| 双引号 loader、脚本版本后缀漏检，维护指引仍有旧克隆 | 检查三处包名与替换次数，要求完整版本，删除退役的私有克隆查找路径并锁定标准技能位置 |
| 窄窗换行、跨页签停留原滚动位置、短摘要截断、PDF 兼容来源缺失 | 断点边界和三位计数回归，筛选与下载共用候选，合成夹具覆盖 arXiv、旧字段和 OA 直链 |
| 收藏使原按钮失效、换篇阅读仍停在旧位置 | 在真实 Chromium 中从第三篇进入详情，收藏、看关联文献再返回原行。换篇复位，重绘后用论文键恢复焦点，详见[验收记录](workbench/README.md) |

## 2026-12-26 工作台第二轮

用户要求降低信息密度并在本机安装。将五种检索方式、四项筛选、批次和论文操作改成按需展开。保留单文件和宿主桥接，采用原生控件、Lucide 与一份离线 Geist 子集，未增加运行时依赖。删除旧静态按钮墙、第二套历史确认、冗余帮助和重复装饰。操作期间同一按钮不能重复提交，内联批注按论文和提交内容消重，保留不同编辑的提交次序。解析轮询忙时延后、失败后重试，忽略过期响应。

独立复测发现从学者模式返回时焦点错位、设置内状态按钮误关设置、隐藏的非法筛选项和窄窗通知遮挡。修复后用同一沙箱复测。宿主验收又发现同色背景和主题覆盖残留，补入渲染断言。依据见 [DESIGN.md](../../DESIGN.md) 及[复测证据](workbench/README.md)。本轮三组自动化分别通过 61、69 和 31 项，另有 8 种宽度的 Chromium 验收。未变更市场和版本。

## v1.11 工作台与宿主

- 检索历史只连接当前挂载期能够证明的来源，其余保留为根。关系图谱仍表示论文关系。列表和详情共享批注草稿，回包只清理对应的已提交版本。只读探索等待之前的写入，但不阻塞后续切换批次。停止等待只释放本地等待和界面，不承诺取消远程任务。
- [界面验收](workbench/README.md)覆盖 13 个布局宽度和 5 个阅读器宽度。设计检查已取消历史豁免。CI 的 Playwright 1.60 使用 Ubuntu 24.04，解决 26.04 无 Chromium 构建的问题。
- v1.11.0 源码 `88e6a97`，市场索引 `4f9041f`。平铺 11 个 GitHub 资产已回下载校验。新增 `build --flat` 输出与该次上传逐字节一致，默认模式仍保留渠道目录。
- 复核后收敛 ZCode 独立包和仓库版的服务键、独立包双清单、Codex 启动命令和三项 Skill 指引。DSH 原生工具前缀、面板 URI、技能名称和数据目录不变。更新旧版 ZCode 独立包后，外部手写的旧 MCP 服务名需要对应调整。未修改用户缓存。

## 2026-12-26 系统性架构降熵与工作台视觉重构（`refactor/architecture-governance`）

基于主线 `6a96ca8` 在隔离 worktree 连续完成 7 批独立提交，实现源码模块化、跨进程韧性、自动化架构与视觉门禁以及工作台全面去框化美感升级；保持全部 24 项 MCP 工具、113 个运行文件预算及单文件离线分发产物兼容：

| 批次 | 内容与关键决策 | 验收结论 |
| --- | --- | --- |
| 批次 1 · MCP 分层 | 将巨石 `mcp-server.mjs` 拆为 `src/shared/`（统一契约与结构化错误）与 `src/mcp/`（25 个无环 ESM 模块，严格 `infra → domain → tools → runtime` 分层），通过 `distribution/assemble.py` 与 `python distribution/build.py sync-bundles` 确定性装配为单文件 `scripts/mcp-server.mjs` 并同步外壳镜像 | `tests/mcp/test_shared_and_modules.mjs` + 既有 MCP 回归全通过 |
| 批次 2 · 韧性与谱系 | 引入跨进程 doc2md 任务租约（`.job-lease.json`）、预览服务表（`.preview-servers.json`）、批次双文件原子 WAL 事务恢复（`.tx-journal.json` + `.bak` 自动前滚/回滚）及检索路径持久化 `state.runLineage` | `tests/mcp/test_resilience_and_lineage.mjs` 覆盖死进程接管、崩溃恢复与谱系持久化 |
| 批次 3 · 面板模块化与局部渲染 | 将巨石 `panel.html` 拆为 `src/panel/template.html`、`styles/00..06-*.css`、`js/01..17-*.js` 并共享 `src/shared/contracts.mjs`；以签名驱动的切片局部渲染取代整页重绘，勾选文献原地复用 DOM 节点，接入 `state.runLineage` 水合并移除 `Node.prototype.appendChild` 补丁 | `tests/zcode-paper-search/test_panel.mjs` 与设计/布局门禁全通过 |
| 批次 4 · Python 热点拆分 | 拆分 `_sciverse.py`、`_ai4scholar.py`、`paper_search.py`、`build_markdown.py` 中的超长函数，保持各外部来源独立语义、计费与错误边界，全仓库 3 项技能的 Python 函数均收敛至 ≤ 238 行 | 检索 103 项、阅读 59 项、文档转换 321 项全通过 |
| 批次 5 · 架构与视觉门禁 | 新增 `tests/architecture/check_architecture.py`（包/镜像漂移、ESM/Python DAG 无环、层级越界、文件/函数体积上限、前后端契约对齐、禁用模式拦截、构建归档禁含 `src/`）与 `tests/zcode-paper-search/check_visual_regression.py`（13 视口黄金基线 + 可选截图像素差分），同步接入 `.github/workflows/tests.yml`；稳定化 `check_layout.py` 视口切换后的双帧 rAF 等待 | 架构单元测试与视觉基线严格校验通过 |
| 批次 6 · 工作台 UI/UX 与美学重构 | 消除“大灰框/悬浮药丸/刺眼钴蓝粗框”等模板感：建立 **暖纸松烟** 主色系（浅 `#FAF9F5 / #35614E`、深 `#1F1E1C / #8DC0A6`）与设置内 4 套低饱和护眼色板（`暖纸 / 石墨 / 月白 / 松烟`）；桌面左栏与阅读目录去框化为透明开放栏与单条发丝分隔线（含 `prefers-reduced-transparency`）；悬浮导航/模式浮层/提示条/批处理条采用克制液态玻璃；统一四级按钮、精修 `<select>` SVG 箭头与自定义 `<input type="checkbox">`；修复 `#confirmActionDialog` 透字、历史无时间行缩进错位及 doc2md 任务卡片标题/进度回退 | `check_design.py`、`test_panel.mjs`（44 项）、13 视口 `check_layout.py`、5 视口 `check_reader.py` 与更新后的 `layout-baseline-metrics.json` 严格基线全通过，全部关键截图实机目检无瑕 |
| 批次 7 · 规范与文档收敛 | 统一更新 `AGENTS.md`、`DESIGN.md`、`ARCHITECTURE.md`、`NODE_BOUNDARIES.md`、`PYTHON_BOUNDARIES.md`、`PROJECT_MEMORY.md`、`GOVERNANCE.md` 与测试说明，消除历史架构描述与旧视觉数值漂移 | 全套测试矩阵 + `build --flat` 11 文件归档零 `src/` 干跑验证通过 |
| 批次 8 · v1.12.0 全栈体验、性能与 DSH 0.4 升级 | 消除 `paper-identity.mjs` 明文 `http://arxiv.org/` 字面量以通过 `dsh-market` 安全扫描；`engines.dsh` 与可选 peer 放宽至 `<0.5.0-0` 并补齐 `package.json` `icon`/`bugs`/`dsh` 元数据与 `locale` `meta.detail`；客户端样式改为 `document.head` 单例防重注；`pickSystemPath` 全面异步化、`listZoteroPdfItems` 并发化、本地 PDF 首屏校验限流降阻；新增 `src/mcp/export-utils.mjs` 支撑 RIS/BibTeX/CSV/Markdown/SVG 导出、脱敏备份恢复、单通道 API 连通测试与旧历史清理，补齐本地 PDF 手动导入、批量多选解析、任务中途停止与长 Markdown 分段续读；`state.json` 消除双份 `evidence` 冗余写盘（向下兼容迁移旧文件），公开市场默认路径通用化为 `sanmu-library/*` 并对已有旧收件箱目录自动兼容，自检清单显示脱敏网络代理状态，全工作台支持中英文双向切换，清理全部后端与清单残留 Emoji | 全部离线架构/设计/TypeScript/MCP/面板/技能/DSH 套件及 Chromium 视觉回归通过 |
| 批次 9 · v1.12.1 npm OIDC 自动发布与网页端 README | 新增 `.github/workflows/publish-npm.yml` 并完成 npmjs.com Trusted Publisher（GitHub Actions OIDC）绑定：GitHub Release 发布后免 Token、免手动 2FA 自动执行构建守卫、将已验 `.tgz` 解压至洁净目录发布（将完整 `README.md` 写入 Packument）并附加 SLSA v1 Sigstore Provenance | 源码 `5c776cf` / 索引 `140fc93` 已发布；OIDC Run `#52059651700` 22s 绿灯，Trusted Publisher 转为 `Status: Valid`，透明日志 `logIndex=4595526358`，Registry `dist-tags.latest=1.12.1`（119 文件、`README.md` 186 行 / 7,753 字符），5/5 GitHub Actions 全部通过 |

## 下一轮任务池

| 事项 | 继续条件与风险 |
| --- | --- |
| [科研数据集检索草案](DATASET_RESEARCH_PLAN.md) | 待评审。先验证样本论文与数据集的关联质量，区分题录、文件与许可，再决定来源、下载及写入范围。保留原稿估算供参考 |
| 宿主后续版本 | PTC 专用工作流、0.3 正式版及后续版本需对应的调用和权限契约。保留当前验证范围。安装记录见 [DSH](DSH.md) |
| 真实环境验收 | 已验证本机桌面加载与既有工作区数据。付费服务、真实文库写入和第三方市场审核不在离线验收范围内 |
