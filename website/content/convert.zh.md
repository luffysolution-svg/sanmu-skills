# 在本机把 PDF 和 PPTX 转成 Markdown

文字版 PDF 和 PPTX 可用 sanmu-doc2md 本地提取，无需配置云端 OCR。若复制不到正文，或复制后出现大量乱码，先查看是否为扫描页，再决定是否使用 OCR。

## 选择处理路径 {#route}

- **文字版论文**　工作台打开「解析」，选择本地文件和本地提取。先转换一篇，抽查第一页、含公式的一页和最后一页。
- **PPTX 课件**　按幻灯片顺序提取文字和图片。比对页数，检查多栏课件的阅读顺序。
- **已有 MinerU 结果**　复用完整的原始结果目录，保留图片和解析文件的相对位置。
- **扫描件**　先确认上传许可。云端 MinerU 需要 Token，会上传材料并可能产生费用。未获许可时请保留在本机。

## 单装技能如何转换？ {#commands}

在 `sanmu-doc2md` 目录中，用 Python 3.10+ 的独立虚拟环境安装依赖。把示例文件名换成自己的路径，使用尚不存在的输出目录。安装依赖需要网络，准备完成后本地提取可离线运行。

```sh
python -m pip install -r requirements.txt
python scripts/extract_local.py "paper.pdf" --out "notes/paper" --agent-index
```

如果输入是幻灯片，只需运行下面的转换命令。

```sh
python scripts/extract_local.py "lecture.pptx" --out "notes/lecture"
```

论文的完整校验还需要 Node.js 和 KaTeX。可用 `python scripts/doctor.py` 检查环境，再按[依赖指南](https://github.com/luffysolution-svg/sanmu-skills/blob/main/skills/sanmu-doc2md/references/setup.md)补齐所需组件。

## 如何验收结果？ {#verify}

以原文件为准。打开生成的 Markdown，确认标题、页码映射和图片链接有效。抽查上下标、负号、单位和跨页表格。公式能渲染只说明语法可解析，不能证明抄写正确。

> 在本机处理 paper.pdf。先检查文字层，输出到新目录，不上传。请列出无法辨认的页码、缺失图片和需要我对照原文复核的公式。

主文与补充材料分开保存，核对 DOI 后再建立关联。下一步可[对照 SI 精读图表](https://luffysolution-svg.github.io/sanmu-skills/read/)。
