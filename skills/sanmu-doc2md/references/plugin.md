# 可选的工作台操作

仅使用当前会话实际列出的工具与参数。单装技能不提供这些工具。没有工具时回到独立流程，不猜测注册前缀或其他技能的路径。

通过完整插件安装时，优先使用随包 MCP 的 `run_doc2md`、`manage_doc2md`；首次解析会在私有数据目录准备 Python 依赖和 KaTeX。CLI 可从包根运行 `node scripts/sanmu.mjs doc2md <脚本名> ...`，例如 `doc2md build-research-document --help`；运行前确认本技能目录上两级确实存在 `scripts/sanmu.mjs`。`node scripts/sanmu.mjs setup` 可预先准备依赖，`doctor` 只检查；`SANMU_NO_AUTO_SETUP=1` 可关闭自动安装。OCR 凭证仍由用户在工作台配置。

按宿主实际列出的工具名调用，先核对工作区与文件。用户要手动多选时用 `pick_system_path` 的 `mode=files`，从 Zotero 选本地附件用 `list_zotero_pdf_items`。每份主文单独提交，配套 SI 用 `siPdfPath`，来自工作台的论文保留 `paperKey`。

- 明确指定 `run_doc2md` 的 `mode`（`research`、`slides`、`book`）和 `ocrEngine`。有可用原生文字且要求本地处理时选 `local_fast`，复用已有 OCR 时选 `existing_raw` 并给出 `existingRawDir`。默认 `mineru` 涉及外部上传与额度，确认用户允许后使用。扫描件不能靠本地文字提取完成 OCR。
- 长任务传 `async=true`，记录工作区和 `jobId`。超时先用 `manage_doc2md` 的 `action=status` 核对。用户要求停止时对该任务发 `cancel`，核实状态后再报告。可续传时用 `resume`，修订章节或修复表后用 `rebuild`。
- `excerpt` 只提供片段。交付前用 `validate` 核对产物并抽查原页。只关闭当前预览时给 `stop_preview` 传入目标 `jobId` 或 `outDir`，无参数会关闭全部预览。
