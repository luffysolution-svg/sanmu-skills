# 分发渠道核验

核验日期为 2026-12-27。公开基准是 [v1.12.2](https://github.com/luffysolution-svg/sanmu-skills/releases/tag/v1.12.2)。本地 1.13.0 尚未发布。发版顺序见[发布手册](PROJECT_MEMORY.md)。

## 公开状态

| 入口 | 本次核对结果 | 后续动作 |
| --- | --- | --- |
| [GitHub Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) | 1.12.2，历史版本共 11 项附件，含 3 份旧渠道归档 | 从 1.13.0 起核对 7 项。不要修改旧标签或删旧附件 |
| [npm 官方源](https://registry.npmjs.org/sanmu-skills) · [国内镜像](https://registry.npmmirror.com/sanmu-skills) | 两边 latest 都是 1.12.2，实际下载各 1,084,786 字节，SHA-1 均为 `13c63bae4f100aa6daa152cbe8edeb82962fe5f9`。两份元数据均含 8,134 字符 README。npm 网页返回 403 验证页，未核实网页呈现 | 复查发布后的版本、README、签名和文件，分别查看网页和源数据 |
| [Awesome DSH 社区详情](https://awesome-dsh-plugin.com/p/luffysolution-svg/sanmu-skills/) · [FindHarness](https://findharness.com/zh/plugins/luffysolution-svg-sanmu-skills) | 社区目录已收录，实测页面均显示 README，缓存内容有差异。Awesome 当前指向 GitHub Release TGZ | 核对详情页的 npm 来源、版本与截图是否更新 |
| [Awesome 索引](https://awesome-dsh-plugin.com/index.json) · [dshmarket 索引](https://dshmarket.com/index.json) · [dsh-plugin-catalog](https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json) | 三份 Discover 数据均未找到包名或仓库标识。另查 npm 目录包 `2026.1227.41707` 内的 index.json 也无条目 | 等待社区探测后重新查询。当前可用包名或 TGZ 直接安装 |
| [创意工坊 PR #343](https://github.com/zhu1090093659/dsh-community-plugins/pull/343) | open，未合并，[主分支清单](https://github.com/zhu1090093659/dsh-community-plugins/blob/main/community.json) 无条目 | 核对审核状态后按实际发布版本更新精确版本号 |
| [Pi](https://pi.dev/packages/sanmu-skills) · [skills.sh](https://skills.sh/luffysolution-svg/sanmu-skills) | Pi 目录已展示安装命令和 README，skills.sh 列出三项技能 | 单独检查目录刷新。SkillsMP 的当前版本未确认 |
| 腾讯 SkillHub | [检索](https://skillhub.cn/skills/sanmu-paper-search)、[转换](https://skillhub.cn/skills/sanmu-doc2md)、[精读](https://skillhub.cn/skills/sanmu-paper-reader) 三个公开页面均显示 1.10.4 | 发布时分别更新原 slug，审核后再次查公开页面 |
| WorkBuddy | 已从本地分发流程移除，未操作线上条目 | 历史条目的平台下架状态仍需单独确认，不再生成专用包。支持通用技能目录的客户端可以单装技能 |

## 客户端与本地候选版

- **DeepSeek Harness**　桌面 profile 中安装的包版本是 1.12.2。取官方 0.3.0-rc.5、0.4.0-rc.1 的 `readPackageDocument` 读取该目录，中文和英文都返回 `invalid`。旧 `meta.detail` 存放文字介绍，必须改为 Markdown 文件路径。修复后本地合集可分别返回 `README.md` 与 `README.en.md`。在 0.3.0-rc.5 和 0.4.0-rc.1 的隔离官方运行时验证宿主调用和本地化详情。详情正文读取与桌面 UI 实际渲染分开核验。未覆盖用户安装。
- **Claude Code、Codex**　使用临时配置和本地仓库市场完成安装，验证三个技能、CLI 和 MCP。Codex app-server 发现 24 个工具并执行 `open_panel`。自建市场安装无法证明官方商店收录。
- **Pi 与通用 MCP**　Pi 测试使用真实扩展和本地 CLI。合集 ZIP 验证唯一 `sanmu` 绑定、面板资源、24 个工具和本地合成 PDF 工作流。
- **ZCode**　1.13.0 起移除专用清单、运行时适配和独立 ZIP，旧发布资产保留。用户目录不做迁移或清理。
- **发布边界**　仓库自带的 [DeepSeek 固定索引](../../distribution/deepseek/index.json) 按本地源码提交的完整 SHA 单独生成。只有推送后远端才能读取新提交。此处不代表完成发布或第三方审核。
