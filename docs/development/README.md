# 维护者文档

安装和日常操作请看[项目首页](../../README.md)与[使用指南](../guide.md)。发布给用户的版本变化记入[更新记录](../../CHANGELOG.md)。下面的文件供维护者使用，排查日志、平台审核状态和构建步骤留在这里。

| 工作 | 从哪里开始 |
| --- | --- |
| 开发或发布前 | [仓库协作规则](../../AGENTS.md) · [项目记忆与发布手册](PROJECT_MEMORY.md) |
| 查看发布现状 | [分发渠道核验](CHANNELS.md) · [打包说明](../../distribution/README.md) |
| 首次安装、技能选择与执行 | [三项技能审查与回归样例](SKILL_REVIEW.md) |
| 改技能、CLI 或 MCP | [架构地图](ARCHITECTURE.md) · [Python 依赖](PYTHON_BOUNDARIES.md) · [Node 执行边界](NODE_BOUNDARIES.md) |
| 适配宿主或诊断工作台 | [DeepSeek Harness 兼容记录](DSH.md) · [工作台维护](WORKBENCH_OPERATIONS.md) |
| 修改界面和更新演示 | [设计规范](../../DESIGN.md) · [页面开发流程](../../.agents/skills/workbench-design/SKILL.md) · [验收记录](workbench/README.md) |
| 查阅原有决策与提案 | [治理记录](GOVERNANCE.md) · [数据集研究方案](DATASET_RESEARCH_PLAN.md) · [文档转换路线图](sanmu-doc2md/ROADMAP.md) |

## 文档归属

- `README.md` 和 `README.en.md` 面向首次使用者。DSH 单栏详情分别维护在 [中文](../../locale/detail.zh.md) 和 [英文](../../locale/detail.en.md)，官网维护见[网站说明](../../website/README.md)。图片使用公开仓库的绝对地址，发布前在工作树中检查对应路径，推送后核验远端。单独技能的 README 保留本技能的使用方法，`SKILL.md` 供助手执行。
- `docs/showcases/` 放面向用户的素材，`screenshots.json` 只列市场使用的 PNG。新截图用当前单文件工作台和合成题录，排除测试断言、错误提示和真实凭证。录制条件见[验收记录](workbench/README.md)。
- `docs/development/` 的历史记录按当时的版本理解。新版本的构建清单以发布手册为准。核验第三方目录时记录日期、链接、可见版本和验证范围。
