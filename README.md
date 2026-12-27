# 三木科研工作台 · Sanmu Research Workbench

[![Release](https://img.shields.io/github/v/release/luffysolution-svg/sanmu-skills?label=release)](https://github.com/luffysolution-svg/sanmu-skills/releases/latest)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[English](https://github.com/luffysolution-svg/sanmu-skills/blob/main/README.en.md) · [产品文档](https://luffysolution-svg.github.io/sanmu-skills/) · [安装](#安装) · [操作演示](#操作演示) · [更新记录](https://github.com/luffysolution-svg/sanmu-skills/blob/main/CHANGELOG.md) · [QQ 交流群](#交流与反馈)

**三木科研工作台（`sanmu-skills`）** 让你在 DeepSeek Harness、Codex 和 Claude Code 里检索论文、追踪引文，把 PDF 和 PPTX 转为 Markdown，再对照正文和补充材料精读图表。完整插件包括三项 Agent Skills、24 个 MCP 工具和 Zotero 联动。每项技能也能单独安装。

**在 DeepSeek Harness 开始**　打开「插件 → 添加插件」，输入 `sanmu-skills` 并启用。进入会话，从右侧栏打开「三木文献检索」。可以直接问助手：

> 找三篇关于光催化产氢的论文，只用免密钥来源。列出 DOI、入选理由和开放全文链接，先不要下载或写入 Zotero。

[按 DOI 追踪引文](https://luffysolution-svg.github.io/sanmu-skills/search/) · [本地转换 PDF 与课件](https://luffysolution-svg.github.io/sanmu-skills/convert/) · [对照 SI 精读图表](https://luffysolution-svg.github.io/sanmu-skills/read/) · [整理 Zotero](https://luffysolution-svg.github.io/sanmu-skills/zotero/) · [安装与排错](https://luffysolution-svg.github.io/sanmu-skills/install/)

## 操作演示

从主题检索进入一篇论文，展开参考文献，再回到检索路径，切换到关系网络和时间轴。演示使用真实工作台和离线模拟题录，论文数据仅供演示。[单独打开动图](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/tour.gif)

<details>
<summary>播放操作演示，查看导航切换和图谱动效 · GIF · 3 MB</summary>

![播放操作演示，查看导航切换和图谱动效](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/tour.gif)

</details>

<details>
<summary>展开 7 张截图，逐步查看检索、阅读和图谱</summary>

| 1. 选择文献源和年份 | 2. 筛选检索结果 |
| --- | --- |
| ![选择文献源和年份](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/search.png) | ![筛选检索结果](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/results.png) |

| 3. 点标题读摘要 | 4. 沿检索路径返回上一步 |
| --- | --- |
| ![点标题读摘要](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/read.png) | ![沿检索路径返回上一步](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/path.png) |

| 5. 查看引文关系 | 6. 按时间追踪后续研究 |
| --- | --- |
| ![查看引文关系](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/network.png) | ![按时间追踪后续研究](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/timeline.png) |

宽屏深色模式下的阅读队列与正文

![宽屏深色模式下的阅读队列与正文](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/workbench/desktop.png)

</details>

## 三个技能怎么选

| 手头有什么 | 可以直接对助手说 | 使用说明 |
| --- | --- | --- |
| 课题、作者或 DOI | “从这篇论文出发，分开列出参考文献、后续引用和相似工作，检查有没有撤稿或勘误。” | [文献检索 · sanmu-paper-search](https://github.com/luffysolution-svg/sanmu-skills/blob/main/skills/sanmu-paper-search/README.md) |
| PDF、扫描教材或课件 | “把这篇论文和 SI 转为 Markdown，保留页码、图表和公式。先看能否在本机完成。” | [文档转换 · sanmu-doc2md](https://github.com/luffysolution-svg/sanmu-skills/blob/main/skills/sanmu-doc2md/README.md) |
| 论文、笔记或一组实验结果 | “解释图 4，把作者的观察和推断分开。比较三篇论文的条件，标出不能直接比较的指标。” | [文献精读 · sanmu-paper-reader](https://github.com/luffysolution-svg/sanmu-skills/blob/main/skills/sanmu-paper-reader/README.md) |

## 安装

想用工作台、Zotero 联动和 **24 个 MCP 工具**，选完整插件。只需要助手按某种方法工作，可以单装技能。同一宿主选一种方式，避免重复加载。

### 完整插件

独立运行需要 Node.js ≥ 22.20 和 Python ≥ 3.10，从 Git 安装另需 Git。首次解析会在私有数据目录准备依赖。云端 OCR 会上传文档并可能产生费用，敏感文件可先用本地提取。

| 客户端 | 安装方式 | 打开工作台 |
| --- | --- | --- |
| DeepSeek Harness | 在「添加插件」填 `sanmu-skills`，国内可选中国大陆镜像源。若发现页搜不到，可直接粘贴[固定 TGZ 地址](https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz) | 对话标题栏或右侧栏 |
| Claude Code | `claude plugin install sanmu-skills --marketplace luffysolution-svg/sanmu-skills` | 让助手调用 `open_panel`，打开返回的本机链接 |
| Codex | 先添加仓库市场，再安装插件，命令见下方 | 重开会话后调用 `open_panel` |
| Pi ≥ 1.4 | `pi install npm:sanmu-skills` | 调用 `open_panel` |
| 浏览器 / 命令行 | `npx --yes sanmu-skills panel` | 浏览器打开本机工作台 |

**Codex** 需要支持 `plugin marketplace` 的 CLI。

```sh
codex plugin marketplace add luffysolution-svg/sanmu-skills
codex plugin add sanmu-skills@sanmu-skills
```

DeepSeek Harness 桌面端直接管理 `desktop` 配置，旧的 `dsh-plugin-sanmu-sidebar` 请保持禁用。刚发版时若安装器暂未选到新版，可按 [Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) 标签指定 `sanmu-skills@版本号`，去掉版本前的 `v`。更多方式见[安装、升级与排错](https://github.com/luffysolution-svg/sanmu-skills/blob/main/docs/guide.md)。

### 只安装技能

使用 WorkBuddy、Codex、DeepSeek Harness 或 Claude Code 等 Agent 时，先确认当前客户端能加载本地技能并允许读文件、执行命令。**单装技能不需要先装三木插件或 MCP。** 能运行哪些功能取决于客户端权限和本机环境。

| 想做什么 | 单装后还需要什么 |
| --- | --- |
| 检索论文、查 DOI、追引文 | Python ≥ 3.10。新查询需要联网，已有批次可离线校验。部分来源需要密钥 |
| 解读已有论文、比较图表 | 助手能读到原文或图片即可。脚本搜索 PDF 文字与提图需要 PyMuPDF |
| 在本机把 PDF、PPTX 转为 Markdown | Python 依赖。论文完整校验还需要 Node.js 和 KaTeX。仅云端 OCR 需要 MinerU Token |
| 使用侧栏、工作台历史或自动回填精读摘要 | 选择完整插件。写入 Zotero 还需可用的授权接口 |

可以让助手按下面的要求安装，或者下载 [Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) 中对应的单技能 ZIP，按客户端支持的方式导入。手动复制时保留整个技能目录，仅复制 `SKILL.md` 会缺少脚本和参考文件。

> 请只安装 sanmu-paper-search，保留已有配置。检查当前客户端能否读取完整技能目录、运行 Python 和写入工作区。用随包脚本做离线自检，先不要查文献或配置密钥。

支持 npx 安装器的客户端也可以用下方命令。把最后一项换成另一个技能名即可。

```sh
npx skills add luffysolution-svg/sanmu-skills --skill sanmu-paper-search
```

也可从 [skills.sh](https://skills.sh/luffysolution-svg/sanmu-skills) 或腾讯 SkillHub（[检索](https://skillhub.cn/skills/sanmu-paper-search) · [转换](https://skillhub.cn/skills/sanmu-doc2md) · [精读](https://skillhub.cn/skills/sanmu-paper-reader)）获取。第三方目录可能晚于 GitHub 更新，安装前请核对版本。

## 交流与反馈

**三木文献检索交流群 · QQ 群号 `1139471080`**　可直接搜群号加入。

<details>
<summary>用 QQ 扫码加入三木文献检索交流群</summary>

<img src="https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/docs/showcases/qq-group.jpg" width="280" alt="用 QQ 扫码加入三木文献检索交流群 · 1139471080">

</details>

遇到问题可提交 [GitHub Issue](https://github.com/luffysolution-svg/sanmu-skills/issues)，附客户端和插件版本、复现步骤及脱敏报错。请勿公开密钥、私人批注或未发表的材料。

[MIT 许可证](LICENSE) · [开发与贡献](https://github.com/luffysolution-svg/sanmu-skills/blob/main/docs/development/README.md)
