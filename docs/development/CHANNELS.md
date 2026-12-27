# 分发渠道核验

## 1.13.1 · 2026-12-27 UTC

[正式版](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.13.1) 的源码提交为 `736ce201d820f07e52812e98606779b79c784896`，注解标签指向索引提交 `3495a460cadc44571403192b30d268a6602d79e5`。流程见[发布手册](PROJECT_MEMORY.md)。

| 入口 | 实测结果 |
| --- | --- |
| [产品文档](https://luffysolution-svg.github.io/sanmu-skills/) · [English](https://luffysolution-svg.github.io/sanmu-skills/en/) | 首次部署。12 页、7 档宽度，线上 28 个文件与构建一致。检查双语切换、免脚本正文、主题、搜索、演示和复制。已生成 [sitemap](https://luffysolution-svg.github.io/sanmu-skills/sitemap.xml) 及 [llms.txt](https://luffysolution-svg.github.io/sanmu-skills/llms.txt)。搜索引擎是否收录须另行评估 |
| [GitHub](https://github.com/luffysolution-svg/sanmu-skills) | 简介、20 个 Topics、主页网址和中英文 README 已更新。首页的演示、7 张截图、二维码均加载成功。回下载 7 项附件逐一比对 SHA-256，全部一致。[固定 TGZ](https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz) 也与本版相同 |
| [npm 官方源](https://registry.npmjs.org/sanmu-skills) · [国内镜像](https://registry.npmmirror.com/sanmu-skills) | latest 均为 1.13.1。两包同为 761,917 字节，SHA-1 为 `d7d0f0bc39e5f027a0db2eb7e3abee06e94d0cdd`，与 GitHub TGZ 内 124 个文件逐项一致。两源均提供 6,234 字符 README。全新缓存的 npx 返回 1.13.1。npm 网页触发 403 验证，排版未经确认 |
| [SkillHub 检索](https://skillhub.cn/skills/sanmu-paper-search) · [转换](https://skillhub.cn/skills/sanmu-doc2md) · [精读](https://skillhub.cn/skills/sanmu-paper-reader) | 公开概述、版本历史和 CLI 下载均为 1.13.1。分别核对 28、36、24 个上传文件，逐字节一致。平台另加 _meta.json |
| [DeepSeek 索引](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/distribution/deepseek/index.json) | Format 1，已固定本版源码，新增 19 个检索词、3 个标签和包图标。0.3.0-rc.5 和 0.4.0-rc.1 的官方解析器、详情读取器及隔离组件验证通过。单栏概述从 locale/detail.zh.md 与 locale/detail.en.md 读取。jsDelivr、unpkg 两种语言均可读，npmmirror 的单文件预览请求返回 403，完整下载正常 |
| [创意工坊 #343](https://github.com/zhu1090093659/dsh-community-plugins/pull/343) | 原申请和条目同步至 1.13.1，目录检查和 21 项测试通过。等待维护者合并 |
| [Awesome DSH](https://awesome-dsh-plugin.com/p/luffysolution-svg/sanmu-skills/) · [FindHarness](https://findharness.com/zh/plugins/luffysolution-svg-sanmu-skills) | 详情为旧缓存，三个社区 Discover 索引中仍无 sanmu-skills。上轮定时抓取早于 npm 首次发布。若新一轮成功构建后仍缺失，检查 [plugins.json](https://awesome-dsh-plugin.com/plugins.json) 中的 npm、version 字段，请维护者定向刷新。用户可单独添加项目索引 |

发布提交的 [Pages](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52107185352)、[npm OIDC](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52107228571)、[标签打包](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52107184819)、[标签回归](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52107184909)、[主分支打包](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52107185379)和[主分支回归](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52107185286)均通过。来源证明见[透明日志](https://search.sigstore.dev/?logIndex=4596159415)。

## 1.13.0 · 历史记录

以下内容按当次核验时的页面和下载结果保留。

2026-12-27 UTC 发布 [v1.13.0](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.13.0)。[源码提交](https://github.com/luffysolution-svg/sanmu-skills/commit/ff77e5bc212ef1d840717ef7b570e981ee3186c8) 后单独提交 [DeepSeek 索引](../../distribution/deepseek/index.json)，注解标签指向 `448e9db656d8ddd2024665a3bcdc207915ef84e8`。发版步骤见[发布手册](PROJECT_MEMORY.md)。

### 安装源与发布包

| 渠道 | 实际核验 |
| --- | --- |
| [GitHub Release](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.13.0) | 当时的正式版。回下载 4 个 ZIP、2 个 TGZ 和 SHA256SUMS，逐一比对本地 SHA-256，7 项一致。[固定 TGZ](https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz) 也已切换。浏览器展开首页的 3 个折叠区，动图、7 张截图及 QQ 群二维码均加载成功 |
| [npm](https://registry.npmjs.org/sanmu-skills) 和 [国内镜像](https://registry.npmmirror.com/sanmu-skills) | 两边 latest 都是 1.13.0。镜像在请求同步后更新。两个下载包均为 760,773 字节，SHA-1 均为 `f9e7fb85c8693f27173cfaf9366394ba112196ca`。解包后 122 个文件与 GitHub TGZ 逐个一致。两边元数据的 5,808 字符中文 README 与包内文件一致。[npm 网页](https://www.npmjs.com/package/sanmu-skills/v/1.13.0) 返回 403 验证页，未能核实网页排版 |
| [DeepSeek 仓库市场](https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/distribution/deepseek/index.json) | 远端 Format 1 清单为 1.13.0，固定至 `ff77e5bc212ef1d840717ef7b570e981ee3186c8`。支持直接输入 `sanmu-skills@1.13.0` 或使用固定 TGZ |
| [SkillHub 检索](https://skillhub.cn/skills/sanmu-paper-search) · [转换](https://skillhub.cn/skills/sanmu-doc2md) · [精读](https://skillhub.cn/skills/sanmu-paper-reader) | 三份 1.13.0 均已公开上架。11:44 UTC 复核原 slug 的概述、版本历史和 CLI 下载，均为新版。检索 28、转换 36、精读 24 个文件逐字节匹配，各包另有平台生成的 `_meta.json`。概述展示各自的技能说明 |

[发布工作流](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52102253194) 通过 npm OIDC 发布，含 [SLSA v1 来源证明](https://registry.npmjs.org/-/npm/v1/attestations/sanmu-skills@1.13.0) 和[透明日志记录](https://search.sigstore.dev/?logIndex=4596092759)。标签的[分发](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52102232182)和[离线回归](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52102232208)、同一提交主分支的[分发](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52102232294)和[离线回归](https://github.com/luffysolution-svg/sanmu-skills/actions/runs/52102232328)均通过。

### DeepSeek Harness 详情与目录

- **详情正文**　使用官方 0.3.0-rc.5 和 0.4.0-rc.1 的读取器与 `DetailDocument` 组件在隔离环境加载线上包。中文读取 `README.md`，英文读取 `README.en.md`。两个版本都渲染正文、动图、双栏截图和群号。组件过滤原始 HTML，图片直接展开，HTML 二维码不显示。GitHub 支持折叠和二维码。未覆盖用户桌面安装。
- **远端预览**　官方 0.4.0-rc.1 读取器从 jsDelivr 和 unpkg 都能取回对应中英文正文。单独使用 npmmirror 的文件预览接口时语言文件请求返回 403，镜像下载完整 TGZ 正常。
- **社区详情**　[Awesome DSH](https://awesome-dsh-plugin.com/p/luffysolution-svg/sanmu-skills/) 和 [FindHarness](https://findharness.com/zh/plugins/luffysolution-svg-sanmu-skills) 可见旧版 README。前者使用的固定 TGZ 已可下载新版。仓库 [screenshots.json](../../screenshots.json) 列出的 7 张图均返回 200，等待社区重新抓取。
- **Discover**　[Awesome 索引](https://awesome-dsh-plugin.com/index.json)、[dshmarket 索引](https://dshmarket.com/index.json) 和 [dsh-plugin-catalog](https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json) 暂无条目。另查 npm 目录包 `2026.1227.41707` 的 index.json，结果相同。
- **创意工坊**　已将原 [PR #343](https://github.com/zhu1090093659/dsh-community-plugins/pull/343) 的条目和说明同步至 1.13.0，目录校验及 21 项测试通过。待维护者审核合并。[主清单](https://github.com/zhu1090093659/dsh-community-plugins/blob/main/community.json)和[发现索引](https://dsh-market.com/manifest/plugin-market-index.json)均无条目。

### 其他客户端

- **Claude Code、Codex**　临时配置下从本地仓库市场验证三个技能、CLI 和 MCP。Codex app-server 发现 24 个工具并执行 `open_panel`。官方商店收录情况未经确认。
- **Pi 与通用 MCP**　[Pi 目录](https://pi.dev/packages/sanmu-skills) 仍显示 1.12.2 的 README。合集 ZIP 已验证唯一 `sanmu` 绑定、面板资源、24 个工具和本地合成 PDF 工作流。
- **ZCode、WorkBuddy**　1.13.0 起不再生成专用包。历史发布资产保留，未改动用户配置或操作旧平台条目。支持通用技能目录的客户端可以单装技能。
