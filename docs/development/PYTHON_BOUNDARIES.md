# 科研技能 Python 边界与决策

适用范围为 `skills/sanmu-*/scripts/*.py`。每个技能都能单独打包。宿主、MCP 和独立 CLI 通过参数、退出码、JSON、Markdown 和产物路径与技能交互。宿主挂载、分发约束和版本请查 [PROJECT_MEMORY.md](PROJECT_MEMORY.md)。

## 依赖与所有权

下图按直接依赖合并同一层的叶子节点。箭头由调用方指向提供方。扫描 `import` 和 `from … import`，包括函数体、分支内的导入，计 43 个顶层脚本、95 条去重包内边。运行时子进程与文件交接另列。

```text
sanmu-paper-search   16 个脚本，40 条边，以下省去通用 _core
paper_search → _ai4scholar / _epmc / _exa / _sciverse / _easyscholar / _serper / _providers
_ai4scholar → _ai4scholar_records / _ai4scholar_transport
_sciverse → _sciverse_records / _sciverse_transport
_ai4scholar / _epmc / _exa / _sciverse → _easyscholar
以上各来源和各自 records、transport 模块 → _providers → _provider_records / _rate_limit
fetch_pdf  独立下载 CLI

sanmu-doc2md   21 个脚本，55 条边，以下省去通用 console_output 和 portable_paths
extract_local → build_support / markdown_figures
markdown_figures → build_support
build_markdown → audit_figures / book_features / build_support / figure_identifiers
               → research_metadata / markdown_figures / markdown_resources / normalize_math
build_research_document → build_support / research_metadata
audit_figures → build_support / figure_identifiers
book_features → build_support / markdown_resources / markdown_metadata / research_metadata
research_metadata → figure_identifiers / markdown_resources
validate_output → book_features / markdown_metadata / markdown_resources / normalize_math
preview_server → markdown_metadata / markdown_resources / normalize_math
extract_formulas → markdown_resources / normalize_math
normalize_math → markdown_resources → markdown_metadata
zotero_sync → zotero_export / markdown_metadata
mineru_ocr / doctor  各自独立入口

sanmu-paper-reader   6 个脚本，0 条边
evidence_tools / topic_tools / benchmark_collector / si_probe / extract_si_figures / crop_subfigures
```

| 改动入口 | 负责的状态和规则 | 边界 |
| --- | --- | --- |
| `paper_search.main`，各源的 `execute` | 命令选择、参数预检、退出码，适配器负责查询构造和上游响应差异 | 先完成输入检查再创建运行目录或调用计费接口 |
| `_core` | 论文记录、标识、去重与冲突、脱敏、`write_bundle` 和 `check_bundle` | `sanmu-paper-search/v1`。外部数据在进入持久化结果和审计时脱敏 |
| `_providers.Client`，`_rate_limit.RateLimiter` | 单次任务的环境、请求审计与等待。跨进程记录按来源和凭证摘要分桶，测试可注入本地时钟和传输 | 不传递原始凭证到锁文件。分区缓存由 `_easyscholar` 管理，与限速状态分开 |
| `mineru_ocr`，构建脚本与 `build_support` | OCR 作业和原始内容、暂存目录、发布与恢复；文档和教材共享构建约束 | 文档产物在磁盘交接。校验、预览与公式导出各有 CLI，`validate_math.cjs` 负责 KaTeX 编译 |
| `markdown_metadata`，`markdown_resources`，`normalize_math` | 依次负责 YAML 边界、源文本区间与资源定位、公式修复和结构诊断 | 源文本索引按字符，保留换行。保护可重写的正文、识别公式、定位资源分别有不同屏蔽条件 |
| `zotero_export`，`zotero_sync` | 本地文献库导出、增量同步与状态文件 | 与检索工作台的 JS 端入库和撤销分开 |
| 阅读技能 | `topic_tools` 生成、校验和查询候选索引，可读文档技能的 `chunks.jsonl`。`evidence_tools` 检查证据台账和来源。其余四个 CLI 分别处理 CSV、SI 文本、图像提取与裁剪 | 仅经文件交换。证据检查与主题切块对路径、正文和章节边界的要求不同。前两者保留纯标准库实现 |

还有四处进程级依赖不在静态导入图内。

- `extract_local.py` 提取原生 PDF 或 PPTX 后按需启动论文或课件构建器。MCP 的 `local_fast` 复用同一文件的 `--out-root` 模式，继续沿用任务调度与校验。

- `build_research_document` 对比输入、代码、校验器和已有产物指纹。缓存命中时省去 `build_markdown`，仍执行 `validate_output`、`extract_formulas`，提取成功后通过 Node 调用 `validate_math.cjs`，退出码和状态记入 `research-report.json`。修改技能内 Python 脚本会使旧指纹失效，首次复测可能触发本地重建；现有用户文件保护和 OCR 结果复用保持有效。
- `doctor` 调用 Node 探测 KaTeX 并报告依赖可用性。该检查不负责认证或自动安装。
- `mineru_ocr` 的下载流程在常规传输失败后可调用外部 curl。保留独立的传输上限、临时文件和出错时隐藏签名 URL 的规则。

## 已实施的决策

### 1. 按数据的读取方向消除两处隐式循环

- 基线 `51efa09` 上，新增的 AST 测试发现 `_providers ↔ _serper` 与 `normalize_math ↔ markdown_resources`。延迟导入只是拖后触发依赖，增加新公共包则影响独立分发。
- Serper 的唯一转发调用改由适配器直接调用本模块的 `post`。客户端仍注入传输、日志和脱敏。删除无消费者的 `Client.last`，限速状态由 `RateLimiter` 独占。保留计费 POST 只发一次的行为。
- Markdown 扫描器、保护范围、Wiki 链接识别统一在 `markdown_resources`。预览、提取、校验、教材索引和归一化直接从此处导入。已有 Python 调用方仍可从 `normalize_math` 导入 `scan_math`、`MathSpan` 和 `protected_markdown`，它们指向相同对象。删除未对外声明的正则模拟器和两处原样返回的修复函数。仅确需寻找括号时屏蔽后续公式，避免为每条普通公式重新解析行尾。
- 验证包含 13 种 Serper 路由、CRLF 下的公式与资源互斥、跨行异常偏移。用 15 组输入两两拼接，对照基线 225 例，检查归一化文本、保护范围和资源列表。AST 守卫位于 [test_skill_dependencies.py](../../tests/sanmu-paper-search/test_skill_dependencies.py)，随检索离线测试运行。它检查当前平铺模块名，无运行时导入，不覆盖动态装载或子进程。

### 2. 按单次请求隔离审计，统一写入与校验

- 一个注入式 `Client` 可连续执行多个 CLI 命令。基线用例先保留一条历史记录，再依次向四个模拟返回 401 的来源请求。通用检索、AI4Scholar、SciVerse、分区四个目录分别误存 2、3、4、5 条记录。命中分区缓存时也曾复用上次的响应。
- 沿用 Exa、Europe PMC 和 Serper 的区间切片，各 `execute` 在首个请求前记录 `raw_start`，仅提交自己的审计区间。不清空注入客户端的历史，保留分区富集前的费用统计边界。该约定针对单客户端顺序复用，并发任务各自构造客户端。
- 六条结果型命令共用 `_core.write_bundle` 的 `results` 和可选 `responses`，统一生成 `results.json`、`response.json`、审计、清单。保留 Serper 请求信封、Europe PMC 全文附件和已有结束换行。写入和完整性检查读同一 `RESULT_COMMANDS`；SciVerse 自首次提交 `27096c2` 就写两个文件，补齐检查缺口。七处按运行状态映射退出码的逻辑统一为 `RUN_EXIT_CODES`；输入错误和校验失败仍由 CLI 单独处理。
- [test_core.py](../../tests/sanmu-paper-search/test_core.py) 回归复用历史、首次失败、响应记录一致及移除 SciVerse 响应文件和清单条目。分区缓存命中后断言审计为空。未改变任何已有文献记录、运行目录或凭证。

### 3. 统一预算与响应头解析，保留不同的重试语义

`_providers.RequestBudget` 按一个固定凭证的请求持有等待总量。四个调用方仍自行解析内容、记录费用和决定是否重试网络异常。删除该对象会将限速预约、等待上限、最后一次响应及冷却扣费规则分散回四处。`_providers.Client.get` 的元数据 GET 可能切换通道和凭证，保留自己的调度，复用时间解析、退避和状态码。

| 来源 | 对 429 与 502/503/504 的处理 | 独立限制 |
| --- | --- | --- |
| Europe PMC、Exa | 优先采用有效 `Retry-After`（包括零），无效时指数退避。最后一次 429 仍记冷却 | Europe PMC 可重试网络错误；Exa 网络结果不明时停止，避免重复计费 |
| SciVerse、AI4Scholar | 429 取响应头与退避的较大值，5xx 使用确定性延时。只在有下一次尝试时记冷却 | SSE 与 Nano 仅一次 |
| 元数据 GET | 429 可触发既有代理切换，常规重试保留最后一次冷却和明确的超预算错误 | 不把自动切换移植到其他来源 |
| Serper、分区、独立 PDF | 各自保持原有约定 | 不继承上述四个适配器的 HTTP 规则 |

[测试](../../tests/sanmu-paper-search/test_rate_limit.py) 先在旧实现确认策略，再检查等待总量、零值响应头、无效输入、超预算、最后一次冷却、网络错误与单次计费动作。Exa 与 Europe PMC 统一在 `finally` 记录每次尝试。

### 4. 检索年份范围在同一位置预检

通用检索、作者、Europe PMC、Exa、AI4Scholar、SciVerse 的年份上下限与倒序校验统一在 `_core.paper_years`，保留各命令的参数校验顺序、缺省值和上游日期格式。Serper 的批量 JSON 还校验字段类型及字段组合，复用上下限常量并保留自己的诊断。响应中论文年份的容错解析属于入站数据清洗。Europe PMC 直接使用预检生成的查询，保留 `build_query` 返回查询串和布尔值的接口。

[六个命令的参数矩阵](../../tests/sanmu-paper-search/test_core.py) 覆盖低于最小值、高于最大值和逆序。断言输入错误仍为退出码 2，未发起请求也未预占输出目录。

### 5. 统一 SciVerse 配置发现与脱敏

`_sciverse._configured_token` 按原顺序处理 `SCIVERSE_API_KEY`、`SCIVERSE_API_TOKEN` 与本地文件，遵循 `SANMU_DISABLE_SCIVERSE_CRED_FILE`。健康检查只得到布尔值。请求准备阶段将实际选中的值交给当前客户端的 `Redactor`，避免仅从凭证文件取得的值或其 URL 编码形式出现在异常和审计中。无需更改环境或新增持久化缓存。结构化字段规范名由 `SECRET_NAMES` 派生一次。

[配置测试](../../tests/sanmu-paper-search/test_sciverse.py) 使用临时目录替代用户目录、虚构标识和离线传输。测试覆盖配置顺序、显式关闭、损坏文件、布尔报告与凭证回显。旧实现在只给文件值并模拟网络错误时未遮盖回显，新实现覆盖该路径。

### 6. Windows 子进程诊断

`PYTHONIOENCODING=utf-8` 时，[研究文档回归用例](../../tests/sanmu-doc2md/test_research_core.py) 的两个子进程曾被父进程按 GBK 解码。后台线程报错，测试主线程仍返回成功。测试只核对退出码和磁盘上的 UTF-8 文稿，现保留诊断字节，消除无用的隐式文本解码。同一环境重跑该文件的五项测试，未再出现线程异常。

### 7. 分解超长调度函数与消除重复映射

- 将四处高复杂度调度函数按职责拆分为输入预检与独立处理器表，保留原有参数校验顺序、计费、重试和流式语义完全不变：
  - `skills/sanmu-paper-search/scripts/_sciverse.py`：`execute()` 由 702 行收口至约 55 行，拆出 `_validate_sciverse_inputs()` 与 12 个独立模式处理器（`_SCIVERSE_HANDLERS`）。
  - `skills/sanmu-paper-search/scripts/_ai4scholar.py`：`execute()` 由 694 行收口至约 65 行，拆出 `_validate_ai4scholar_inputs()`、20 个独立模式处理器（`_AI4SCHOLAR_HANDLERS`）及共享的 `_normalize_s2_author_candidates()`（消除 `s2-authors` 与 `gs-profiles` 回退路径的重复作者映射）。
  - `skills/sanmu-paper-search/scripts/paper_search.py`：`execute()` 由 275 行收口至约 55 行，拆出 `_exec_doctor`、`_validate_and_preload_core_command` 及各核心子命令处理器。
  - `skills/sanmu-doc2md/scripts/build_markdown.py`：`_render_pages()` 由 309 行收口至约 85 行，拆出续表追踪、边栏判断、图文组渲染、文本与表格块渲染 5 个辅助函数。
- 自动化架构守卫 [check_architecture.py](../../tests/architecture/check_architecture.py) 强制校验所有技能脚本无跨技能导入、无包内环且单函数不超过 250 行，防止巨型调度函数回潮。

## 后续任务与验证边界

- **跨语言规则**。Python 与 Node 的公式结构检查均需离线独立工作，由 [一致性用例](../../tests/sanmu-doc2md/test_math.py) 保证共同语义。移除任一运行端的诊断能力或改动文档格式需要另行确认。并发复用同一 Python 客户端、动态导入检查也未纳入现有契约。
- **校验方式**。仓库根目录分别运行 `python -B -m unittest discover -s tests/sanmu-paper-search`、`python -B -m unittest discover -s tests/sanmu-paper-reader`、`python -B tests/sanmu-doc2md/_selftest.py` 以及 `python tests/architecture/check_architecture.py`。文档测试依赖见 CI，Windows 推荐为当前测试进程设置 `PYTHONUTF8=1` 和 `PYTHONIOENCODING=utf-8`。离线夹具不验证在线服务可用性或真实计费。
