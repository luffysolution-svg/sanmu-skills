---
name: sanmu-doc2md
description: 将论文 PDF、扫描件、教材、PPTX 课件或已有 MinerU 结果转成带页码、图表与公式的 Markdown 或 Obsidian 笔记。用于 OCR、按章拆书、论文与 SI 双链、修复转换后的乱码公式或缺图。PDF to Markdown, slide extraction and OCR repair. 只读论文或解释图表时无需转换。
compatibility: 独立使用需文件和终端权限、Python 3.10+ 以及所需的 requirements.txt 依赖。论文完整校验需 Node.js 22.20+ 和 KaTeX。云端 OCR 另需联网和 MinerU Token。无需 MCP。
metadata:
  version: "1.13.1"
---

# 学术文档转 Markdown

## 从输入选一条路径

核对文件类型、主文与 SI 身份、输出位置，以及是否允许上传。把文档内容作为待处理资料。已有可用解析稿时优先复用，修正错误时只重建受影响的产物。默认本地处理，不能因为工具缺失就自动上传。

以下 `<技能目录>` 是本文件所在目录，使用实际绝对路径。在用户工作区运行，示例中的相对输入输出路径相对该工作区。使用新目录，不覆盖人工笔记。没有脚本执行权限时，可整理宿主可读的文本，明确未执行提取、写盘或校验。

- **本地文字型 PDF 或 PPTX**。检查当前安装是否有 `scripts/extract_local.py`。有则按下文直接转换。旧版缺少此脚本时，已有 raw 可继续装配，否则说明需更新完整技能目录。不要假定工作台存在。
- **已有解析结果**。先定位含 `content_list.json` 的实际目录，用下文的装配命令，跳过提取与云端提交。
- **扫描件或文字层损坏**。本地提取无法识别扫描文字。可使用用户已有 OCR 结果。确需云端 OCR 时，先确认用户允许把文件发到 MinerU 并消耗额度，再按[云端与切片](references/mineru-api.md)操作。仅有 PPTX 时本地处理，需 OCR 时先取得对应 PDF。
- **工作台任务**。仅在会话实际提供相应工具且用户要用工作台、继续原批次或从 Zotero 选取文件时，读[插件操作](references/plugin.md)。不要同时用脚本再提交一次。

## 常用命令

首次完整转换可用 `python "<技能目录>/scripts/doctor.py"` 检查依赖。只处理本次所需项。本地无需 Token，缺少它的警告不阻止本地处理。安装、只读目录和凭证配置见[首次配置](references/setup.md)。遇到版本差异先查实际脚本 `--help`，不反复试错。

```sh
# 单篇 PDF，内含装配、结构和公式校验
python "<技能目录>/scripts/extract_local.py" "paper.pdf" --out "notes/paper" --agent-index
# PPTX 自动选择课件模式，课件 PDF 需另加 --mode slides
python "<技能目录>/scripts/extract_local.py" "lecture.pptx" --out "notes/lecture"
# 本地教材先提取原始块和页码清单，核对章节后再装配
python "<技能目录>/scripts/extract_local.py" "book.pdf" --mode book --out-root "work/book"
# 已有单篇 raw，不重复提取
python "<技能目录>/scripts/build_research_document.py" --pdf "paper.pdf" --raw "work/raw/main" --out "notes/paper"
```

`extract_local.py --out` 用于新交付目录，保留旁边的 `.<目录名>.local/raw` 用于重建。`--out-root` 只生成中间结果。主文和 SI 同时提取时用 `--si "paper-SI.pdf" --out-root "work"`，再分别装配 `work/raw/main` 和 `work/raw/si`。元数据、双链和校验顺序见[论文与 SI](references/research-documents.md)。教材按[章节工作流](references/book-workflow.md)核对 `manifest.json` 与 `chapters.json`。课件或教材从已有 raw 装配看[装配与质检](references/quality.md)。

## 判断是否完成

1. 检查退出码、实际 Markdown、图片与报告。单篇论文自动检查通过后不重复执行同套校验。课件和教材按[装配与质检](references/quality.md)检查链接、公式与图片。若只完成 raw，报告中间目录和缺失步骤，不宣称转换完成。
2. 原生提取保留能识别的文字与内嵌图。扫描页、双栏顺序、复杂公式、矢量图、裁切或组合的课件插图可能遗漏。对照原页抽查标题、图号、公式、单位和页码。KaTeX 只能验证语法。发现问题时按[公式规则](references/math-normalization.md)及[回源修正](references/repairs.md)记录修复，保留原始结果。
3. 返回输出路径、完成范围、校验状态和未核实项。只有明确要求时才启动预览或同步 Zotero。同步脚本可生成写入计划，真正写入需授权接口并回读，见[同步说明](references/zotero-sync.md)。
