# 装配与质检

仅加载当前步骤，命令示例的输入输出相对用户工作区。替换占位符后使用，论文元数据和 SI 参数可省略。

## 用原生文字校对 OCR

OCR 常把形近字、同音字和希腊字母认错，比如“轫致辐射”认成“韧致辐射”、`ν` 认成 `v`。课件模式下，装配脚本会把位置重叠（重叠度 > 0.5）且文字相似（相似度 ≥ 0.9）的 PPTX 原文自动替换进来，差异大的记进 `build-report.json` 的 `review` 字段等人工复核。有文字层的 PDF 目前不会自动替换，需要自己对照。

## 图表

按可靠程度取图：

1. **源文件内嵌原图**：未经旋转、裁剪、未与其他对象重叠时直接用。PPTX 里被裁剪、旋转、翻转或放在组合里的图片不能直接取底图，否则会暴露裁剪区域。仅有 PPTX 时本地提取可能跳过这些图，有对应 PDF 时再核对并裁切。
2. **从原 PDF 按整幅区域裁切**，至少 3 倍缩放，适用于扫描件和多对象拼成的图。
3. **表格里的图片**（如章末二维码）会被提取成独立图片，避免转表格时被吞掉。
4. **复杂大表、环状化学键这类二维结构**：加 `--keep-table-images`，Markdown 表格和原版裁图同时保留，前者便于搜索，后者用来核对。

图片按内容哈希（SHA-256 / SHA-1）去重，挂图讲解里反复出现的同一张图只存一份。完全落在图片区域内（重叠度 > 0.6）且少于 12 个字符的文字块视为图内标签，不再重复写进正文。

多面板图常被 OCR 拆成碎块。单篇论文流程默认开启 `--auto-repairs`，但只合并证据充分的情况：同页、同图号或有明确 `(a)/(b)` 标记、空间相邻且中间没有正文，并且必须同时提供原 PDF 和 manifest。跨栏、离得远、缺题注的候选只导出草稿，由人核对：

```bash
python "<技能目录>/scripts/audit_figures.py" <raw目录> --manifest manifest.json --out-repairs repairs-draft.json
```

补充材料编号（`Figure S1`、`Fig. S1`、`Table S1`、`Scheme S1`、`Supplemental/Supplementary Figure 1`、`Supplementary Note 1`、`附图 S1`）会被放进独立的 `supplemental:` 命名空间，避免和正文的 `Figure 1` 混在一起，编号和归属仍需核对。

## 公式

保留行内 `$...$` 和独立 `$$...$$`。装配器会做一轮保守的语法归一化（中文改用 `\text{}`、拆开 `\vertz`、`\vertj`、`\vertHg`、`\cdotkg` 这类粘连命令、`<`/`>` 转为 `\lt`/`\gt`、`<<`/`>>` 转为 `\ll`/`\gg`、HTML 表格里的不等号先实体化等）；涉及式号、化学结构或符号含义的改动，要回原页确认后通过 repairs 修，不要凭猜。标题里的化学式保留 `$\mathrm{CO}_2$`，纯文本位置（图片 alt、纯文本大纲）用 `CO₂`，不要留下 `CO_2` 这种半成品。

15 条规则和真实前后对照见 [math-normalization.md](math-normalization.md)。

## 装配

```bash
# 课件
python "<技能目录>/scripts/build_markdown.py" --raw ./ocr-work/raw --out ./知识库 \
    --mode slides --source-dir ./课件 --pdf-dir ./课件PDF

# 教材（chapters.json 的写法见 book-workflow.md）
python "<技能目录>/scripts/build_markdown.py" --raw ./ocr-work/raw --out ./知识库 \
    --mode book --manifest ./ocr-work/manifest.json --chapters ./chapters.json \
    --pdf <整本PDF> --keep-table-images

# 论文（有 SI 时加 --si-doc；构建 SI 本身时用 --supplement-to 指回主文）
python "<技能目录>/scripts/build_research_document.py" --pdf <论文PDF> --raw <OCR目录> \
    --out "./科研知识库/第一作者 等 - 年份 - 标题" \
    --metadata ./library.json --id <条目key> \
    --si-doc "第一作者 等 - 年份 - 标题 - SI"
```

装配时值得留意的几点：

- **段落和标题宁可保守**。不要因为缺句末标点就跨页拼接，那样容易把正文和习题粘在一起。`1. 晶胞概念` 是小节标题，`1. 计算这个数` 是习题题干；以“。？！”结尾或位于习题区的编号行保留为列表或正文。
- **页脚要区分**。`page_footnote` 常装着学术注释、数据来源和公式说明，确认是运行页脚、页码或扫描噪声后才能删；`ref_text` 按正文保留。
- **回源修复**用 `--repairs repairs.json`：每条修复都带原值 `old` 作守卫，原值对不上就停止，原始 OCR 不动。文字、图块、题注、跳过碎块的写法都在 [repairs.md](repairs.md)。
- **交付目录保持干净**：只放导航、正文和图片；构建状态默认在旁边的 `.<目录名>.build/`，可用 `--state-dir` 改到别处。清理旧切图用 `--prune-orphans`，它只删 `.build-ownership.json` 记录为本工具生成且已不再引用的文件。
- **给 Agent 检索用**：只有用户明确要做 RAG 或后续检索时才加 `--agent-index`，生成 `agent/` 分块和原页映射。需要主题入口时可交给 `sanmu-paper-reader` 的 `topic_tools.py`；没装那个技能也不影响转换。

## 校验

课件、教材或手动修订后按需执行。论文入口已做过的检查直接读取报告。只有确认原文无公式时才给 `validate_math.cjs` 加 `--allow-empty`。

```bash
python "<技能目录>/scripts/validate_output.py" ./知识库 --images-dir images
python "<技能目录>/scripts/extract_formulas.py" ./知识库 --out formulas.json
node "<技能目录>/scripts/validate_math.cjs" formulas.json
```

主文和 SI 分在不同目录时，加 `--resource-root <共同父目录>`，否则跨目录双链会报目标缺失。修完失败项再重跑。几点解读：

- KaTeX 通过只说明语法被接受，不代表公式和原文一致；遇到 MathJax 支持而 KaTeX 不支持的写法，记下原式和实际显示，不要为了通过检查改坏原式。
- 源图片候选数、解析出的图片数和正文引用数含义不同，不必相等。未被引用的图片会列出来，默认保留。
- 校验器会屏蔽公式区域，避免把化学式里的方括号误报成失效链接；文档里故意展示的图片语法要放进标注了语言的代码块。

## 渲染验收

```bash
python "<技能目录>/scripts/preview_server.py" ./知识库 --port 8766 --katex-dir "<技能目录>/scripts/node_modules/katex/dist"
```

打开 `http://127.0.0.1:8766/`，确认 `document.documentElement.dataset.ready === "true"` 且 `.math-error` 数量为 0，再看各章图片是否都加载出来。图片能显示只代表文件没坏，面板是否完整、题注是否配对仍要对照原页。

本地通过之后，再到用户实际使用的客户端（通常是 Obsidian 的阅读视图和实时预览）检查公式、伪链接和图片。做不到时，在交付说明里写明“客户端终验未完成”。

## 经验与陷阱

这些都是实际转换中踩过的坑：

- **下载结果时 TLS 握手 EOF**：本机代理用 fake-IP 接管 DNS 时，`cdn-mineru.openxlab.org.cn` 会被解析成 `198.18.x.x`，而 `mineru.net` 照常能通，很容易误判成网络正常。脚本已内置回退：用公共 DoH 查真实 IP，再用 `curl --resolve` 下载，TLS 校验保持开启。
- **坐标系混用**：`content_list.json` 的 bbox 是 0–1000 归一化坐标；`layout.json` 是页面点坐标，要按每页实际宽高换算，不能写死全书尺寸。定位图题要用 layout 里题注自己的框，不能用整个图块的框。
- **`image` 和 `chart` 是两种块**，题注字段名也不同（`image_caption` / `chart_caption`），只处理 `image` 会漏掉所有曲线图。
- **跨页续表**：MinerU 会把后续页内容并进首页表格，后页只剩空占位块。先对照原页确认内容确实已并入，再保留空块。
- **模型说明混进正文**：空白页偶尔会冒出 `The Ground Truth image displays...`、`According to Rule 2...` 这类模型说明。装配器会过滤，交付前再扫一眼。
- **扫描边缘噪声**：藏书章、条形码会被认成“用应从请勿填清文件中？”这样的乱句，常见于章首、章末几行和页面上下边缘（y < 80 或 y > 920）。确认后用 repairs 清空，做法见 [repairs.md](repairs.md)。
- **配合物物态被当成链接**：`[Fe(CN)6](aq)` 在 Markdown 里会被解析成指向 `aq` 的链接，要放进数学环境。解释性方括号确实与链接语法冲突时，核对后改成全角 `［...］`。
- **公式过了 KaTeX，Obsidian 里照样出错**：两个引擎不一样，语法通过不等于显示正常。
- **Obsidian 找不到刚写入的图片**：一次写入几百张图时，文件监视器可能跟不上。先确认路径和图片本身没问题，再重载 Obsidian。
- **Windows 长路径**：只在写入时加 `\\?\` 前缀、枚举时却用普通 `rglob`，会漏掉超长路径下的文件。枚举、读取、写入、校验要走同一套路径处理，目录访问错误不能静默吞掉。
- **用字符拼凑化学结构**：三元环、多边形骨架用 `\begin{array}` 加 `\backslash` 硬拼，结果既解析不了也看不懂，直接保留原图裁切。
- **私人材料别进仓库**：用户的 PDF、文献库元数据、未公开数据都不要提交到版本控制。
