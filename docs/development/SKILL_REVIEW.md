# 单技能安装与指令审查

以 [Agent Skills 规范](https://agentskills.io/specification) 中的目录、`description`、`compatibility`、`metadata` 与按需加载规则为依据。对照版本为 `ad5132d`。[1.13.0 发布回执](CHANNELS.md)记录各渠道实际版本。旧版本的发行附件不随工作树变化。

## 用户第一次使用时的判断

| 入口 | 发现的问题 | 本次处理 |
| --- | --- | --- |
| 安装 | 源码可通过标准校验，原来的三个 ZIP 都因混入 SkillHub 顶层字段被严格校验器拒绝 | 保留原版技能头、许可证与随附文件。SkillHub 目录单独生成。构建时核对实际脚本路径、版本和元数据长度 |
| 检索 | 服务名挤占触发描述，查旧批次和联网查新混在一起，正文缺首条可执行命令 | 优先识别题录、附件和批次。直接给出带新输出目录的命令。只在需要时加载来源和工作台说明 |
| 转换 | 单装后构建器需要 raw，本地提取只存在于 MCP；容易误以为必须配云端 OCR | 将原生提取迁至 `scripts/extract_local.py`，独立技能、CLI 和工作台共用。明确区分本地提取、复用 raw 与授权上传 |
| 精读 | 解释一张图也可能加载大量学科规则和工作台指令。空白 Markdown 清单易被误解为无源文件 | 先读已有材料，证据清单和索引按需建立。附件获取与阅读分开，未读取的图表不推断内容 |
| 版本 | 共享目录和客户端安装目录可能同时提供旧版技能 | 使用当前加载目录的版本、脚本和帮助，不混用其他客户端路径。完整插件只在存在相应工具时参与任务 |

三份 `SKILL.md` 合计从 23,377 个字符减至 7,421 个，按 UTF-8 解码后计数，包含元数据，未把按需加载的参考文件计入。字符数不能直接换算为模型耗时或成功率。

## 选择与执行检查

按文献获取、文档转换、已有材料分析和无关请求预先标记下方 15 个例子。每个版本由一个独立 Agent 只看三份描述并选择一个入口或不启用。对照版和第一轮改稿均符合 14 条，都漏掉了第 10 条。补充离线校验后，另一位 Agent 对同一组请求的判断符合 15 条。题目参与过修改，指标仅用于回归，不能外推到各客户端的真实调用率。

两个独立 Agent 还分别看过新旧入口正文，模拟 SI 定位、本地论文转换与离线批次校验。旧版能给出第一项的可执行命令，后两项需要另查参数或缺少入口。改稿后可直接找到三项命令。

| 请求 | 预期入口 |
| --- | --- |
| 这份 SI 我已经下载了，帮我定位光源参数在哪一页。 | `sanmu-paper-reader` |
| 这篇论文的 Supporting Information 去哪下载？给我拿到附件原件。 | `sanmu-paper-search` |
| 解释 Fig. 4b 和 4d 有什么关系，只看上传的 PDF。 | `sanmu-paper-reader` |
| 把 Fig. 4 在转出的 Markdown 里缺的两张子图补回来。 | `sanmu-doc2md` |
| 这篇预印本的正式 DOI 是什么？有没有撤稿或勘误？ | `sanmu-paper-search` |
| 课件 PPTX 转成带图的 Obsidian 笔记，别上传。 | `sanmu-doc2md` |
| Compare these three papers and flag differences in measurement conditions. | `sanmu-paper-reader` |
| 查一下有哪些人后来引用了这篇文章，别把推荐当引用。 | `sanmu-paper-search` |
| 把扫描教材按章拆开，先不要传云端。 | `sanmu-doc2md` |
| 我有一批旧检索结果，请离线校验文件完整性。 | `sanmu-paper-search` |
| 把这段 Markdown 翻译成英语，标题层级不变。 | 不启用 |
| 这段 CSS 的表格为什么会横向溢出？ | 不启用 |
| OCR 结果已经有了，只组装这篇论文和 SI 的双向链接。 | `sanmu-doc2md` |
| 只根据我给的笔记和原文，判断这个机理是否有证据支持。 | `sanmu-paper-reader` |
| 写一封邀请讲者参加组会的邮件。 | 不启用 |

## 可复现验收

在装有三项技能测试依赖和 KaTeX 的开发环境中，从仓库根运行。测试仅向临时目录解压目标技能，工作区与安装路径分离，包含空格和中文，无 MCP、插件或 API 凭证。检索与 Markdown 清单检查用 `python -S`。PDF 和 PPTX 测试使用已准备好的本地依赖。

```sh
python -B tests/harnesses/test_standalone_skills.py
python -B -m unittest discover -s distribution/tests
python distribution/build.py check
```

- 单技能覆盖检索自检、离线校验和改动检测，Markdown 清单、SI 关键词与页码，论文与 SI 提取、公式校验、页码索引、课件转换、教材清单和无文字页提示。
- 额外使用公开示例查询验证免密钥 Crossref 检索，返回 2 条并通过校验。不会在 CI 发起该查询。
- 本地 Codex 的 `skills/list` 从临时技能目录识别三个单装技能，并额外发现共享目录的旧同名转换技能。未改动用户配置。Claude Code 和 Codex 另验证完整插件安装，DSH 0.3 与 0.4 使用隔离运行时。未在 WorkBuddy 实机验证，也未提交真实云端 OCR 或写入 Zotero。
