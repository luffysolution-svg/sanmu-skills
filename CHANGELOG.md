# 更新记录

[使用指南](docs/guide.md) · [已发布版本和下载](https://github.com/luffysolution-svg/sanmu-skills/releases)

## [1.13.1](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.13.1) · 2026-12-27

- DeepSeek Harness 的「概述」改为中英文单栏快速指南，保留侧栏入口、示例和隐私提醒。动图、双栏截图和二维码仍可在 GitHub 查看。
- 新增[中英文产品文档](https://luffysolution-svg.github.io/sanmu-skills/)，可按任务搜索安装、引文追踪、PDF 和课件转换、论文精读与 Zotero 操作。
- 自建插件索引增加图标、中英文检索词和标签。插件、三项技能、CLI 和 MCP 版本对齐，工具名与参数不变。

## [1.13.0](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.13.0) · 2026-12-27

- 修复 DeepSeek Harness 0.3 和 0.4 打开插件详情时无法加载 README 的问题。中文和英文界面分别读取对应的说明文件。
- 单装文档转换技能也可直接处理带文字层的 PDF 和 PPTX，工作台复用同一提取脚本。扫描件仍需 OCR。
- 单技能 ZIP 保留标准技能头与许可证。SkillHub 上传目录单独生成，避免严格校验的客户端拒绝安装。
- 三个技能、完整插件、CLI 和 MCP 使用同一版本号。单独安装的技能可在 `SKILL.md` 的 `metadata.version` 核对版本。
- 更新助手使用说明。找旧论文先查本地历史，解析中断先检查原任务，精读时分段读取原文并将摘要与个人批注分开保存。沿用原有 24 个工具和参数。
- 首页增加检索到引文时间轴的操作演示、双栏截图和 QQ 交流群。使用指南补充升级、快捷键和排错。
- 停止维护和打包 ZCode、WorkBuddy 专用版本。需要继续更新时，可改用完整插件或单独安装所需技能。已有记录请先备份。

## [1.12.2](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.12.2) · 2026-12-27

首次安装依赖时支持国内镜像回退。DeepSeek Harness 可按 npm 包名安装，增加市场截图清单。

## [1.12.1](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.12.1) · 2026-12-27

npm 发布包增加可供目录读取的 README 正文。

## [1.12.0](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.12.0) · 2026-12-27

- 支持 DeepSeek Harness 0.4 系列的会话草稿追加，保留原有输入内容。
- 新增跨批次查找、精读摘要、离线 Markdown 预览、纸色偏好和快捷键。可导出题录、图谱和备份。
- 支持多选文件解析、停止任务和继续原批次，改进检索速度与历史路径恢复。

## [1.11.1](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.11.1) · 2026-12-26

统一 ZCode 侧栏使用的 `sanmu` 服务，更新工作区与单独安装说明。

## [1.11.0](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.11.0) · 2026-12-26

适配 DeepSeek Harness 0.3。宽屏增加阅读队列，侧栏支持沿检索分支返回，查询等待可以中断。

## [1.10.4](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.10.4) · 2026-11-11

修复 DeepSeek Harness 批量工具调用错误与面板操作重复写入会话的问题，增加长文本分段读取。
