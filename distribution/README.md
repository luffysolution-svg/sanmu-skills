# 渠道发布

**简体中文** · [English](README.en.md) · [返回合集](../README.md)

技能源码只维护在 `skills/`，各渠道的包都由 `build.py` 从同一份源码生成：

| 渠道 | 发布物 | 方式 |
| --- | --- | --- |
| Claude Code / Codex / ZCode | 仓库本身（`.claude-plugin/`、`.agents/plugins/`）及 `zcode/` 插件包 | 推送即生效，用户从仓库市场或 Release 安装 |
| npx skills / skills.sh / SkillsMP | 公开 GitHub 仓库 | 自动索引 |
| GitHub Release | 合集 ZIP + 各平台适配包 + `SHA256SUMS` | `gh release create` |
| 腾讯 SkillHub | `skillhub/<技能名>/` 目录 | `skillhub publish` |
| WorkBuddy | `workbuddy/<技能名>-paid-<版本>.zip` | 开放平台网页上传 |

## 版本与打包

只改 `manifest.json` 的 `version`，运行 `python distribution/build.py sync-versions`。只改共享资源时运行 `sync-shell`。检查差异后暂存新增文件和镜像，构建只打包 Git 已跟踪文件。仓库根目录需 Git 与 Python ≥3.10，输出目录必须是新目录。

```sh
python distribution/build.py check
python -B -m unittest discover -s distribution/tests
python distribution/build.py build --out dist/channels
```

## 构建产物

`dist/channels/` 下：

| 文件 | 用途 |
| --- | --- |
| `sanmu-skills-<版本>.zip` | 完整合集：三技能、Claude/Codex 市场清单、Pi 扩展、DSH 完整工作台、CLI、MCP 与浏览器工作台 |
| `skillhub/<技能名>/` | 交给 `skillhub publish` 的目录 |
| `skillhub/<技能名>-<版本>.zip` | 与上面目录内容一致的归档，根部是 `SKILL.md` |
| `workbuddy/<技能名>-paid-<版本>.zip` | WorkBuddy 技能包，根部是 `SKILL.md` |
| `zcode/sanmu-paper-search-zcode-plugin-<版本>.zip` | ZCode 桌面端「三木文献检索」侧栏插件包（由 `distribution/zcode/` 外壳与三技能源码自动同源组装） |
| `npm/sanmu-skills-<版本>.tgz` | Pi / DSH / npm 安装器接受的标准 `package/` tarball，与完整合集同源 |
| `npm/sanmu-skills.tgz` | 与版本包逐字节一致；固定文件名供 DSH 市场跟踪最新 Release |
| `SHA256SUMS` | 以上 8 个 ZIP 与 2 个 TGZ 的 SHA-256，LF 换行 |

**平台专用元数据只在构建时注入**，源码 `SKILL.md` 保持标准格式，正文和资源在各渠道完全一致：

- SkillHub：`slug`、`displayName`、`version`、`summary`、`license`；
- WorkBuddy：`display_name`、`display_name_en`、`description_zh`、`description_en`、`version`、`author`。

SkillHub 展示名写在 `manifest.json` 的 `displayName`；WorkBuddy 使用独立的 `workbuddyName` 标识和 `workbuddyDisplayName` / `workbuddyDisplayNameEn` 展示名。简介共用 `summary` / `summaryEn`，作者写在顶层 `author`。

两个平台都会拒绝没有扩展名的文件，所以 `skillhub/` 和 `workbuddy/` 包里不含 `LICENSE`；许可证信息由 frontmatter 和合集包提供。

## 完整插件与宿主验收

DSH 通过已认证的 `sanmuWorkbench/request` 加载 HTML 并调用工具。GET 路由仅作兼容。旧侧栏保持禁用，见[兼容矩阵](../docs/development/DSH.md)。独立包与仓库版 ZCode 都由唯一的 `sanmu` 服务提供 `ui://sanmu-paper-search/panel.html`。独立包的 `.claude-plugin` 清单由其 `.zcode-plugin` 清单生成。

以下命令使用临时目录进行宿主测试。缺少可选运行时的项目会明确跳过。

```sh
node --test tests/harnesses/*.mjs
SANMU_TEST_HOSTS=1 python tests/harnesses/test_marketplace_hosts.py
```

## Claude Code 与 Codex

```bash
claude plugin validate .claude-plugin/marketplace.json --strict
claude plugin validate .claude-plugin/plugin.json --strict
```

Codex 的仓库市场是 `.agents/plugins/marketplace.json`，以本地来源 `./` 指向根插件。可以在独立的测试配置里添加本地市场，再执行 `codex plugin add sanmu-skills@sanmu-skills` 验证。

自建 GitHub 市场不等于进入 Anthropic 或 OpenAI 的官方目录。OpenAI 公共目录需要另外通过[开发者平台提交](https://developers.openai.com/plugins/deploy/submission)，上传 ZIP、处理检查结果后等待审核。

## DeepSeek 自建市场

`deepseek/index.json` 遵守官方 format 1，Git 来源固定为实际含完整包的 40 位提交。先提交功能代码，再运行 `python distribution/deepseek/generate_index.py --commit <完整提交SHA>` 生成索引并提交；版本必须取该提交的 `package.json`。索引是发布元数据，不进入技能或 npm 运行包，避免自引用提交问题。

DSH 桌面端通过现有「插件 → 添加插件」输入 GitHub 仓库标识（`github:luffysolution-svg/sanmu-skills`）或完整 TGZ 下载地址安装。保留的 `desktop` profile 由桌面端管理；普通 CLI 仅用于其他已有 profile，例如 `dsh plugin --profile <已有的非desktop-profile名> add github:luffysolution-svg/sanmu-skills`。`deepseek/index.json` 作为 format 1 索引发布元数据。Pi 使用 `pi install` 原生包入口，`pi-package` 关键字为目录提供元数据，不能把提供关键字称为已被官方收录。

## GitHub Release

用 `--flat` 生成平铺的 8 个 ZIP、2 个内容相同的 TGZ 和按文件名校验的清单。保留 dshmarket 使用的固定名 `sanmu-skills.tgz`。提交索引、推送标签和下载验收按[发布手册](../docs/development/PROJECT_MEMORY.md)执行。

```sh
python distribution/build.py build --flat --out dist/release
```

## 腾讯 SkillHub

各技能沿用以下 slug。审核和上架状态以平台控制台为准。

| 技能 | slug |
| --- | --- |
| sanmu-doc2md | `sanmu-doc2md` |
| sanmu-paper-reader | `sanmu-paper-reader` |
| sanmu-paper-search | `sanmu-paper-search` |

上传请用构建产物，不要用 `skills/<技能名>/` 源码目录：源码目录里的 `node_modules/`、`__pycache__/` 会让 doc2md 超过 200 个文件的上限，其余技能的 `.pyc` 会被跳过。后续版本在控制台“版本历史”中更新，slug 不变。

使用 API Token 发布前，按[官方教程](https://skillhub.cn/tutorials)完成实名认证和配置。官方的 Windows 教程使用 WSL。Token 不要写进源码、命令示例或提交记录。

```bash
skillhub auth whoami
skillhub publish ./dist/channels/skillhub/sanmu-doc2md --dry-run
skillhub publish ./dist/channels/skillhub/sanmu-paper-reader --dry-run
skillhub publish ./dist/channels/skillhub/sanmu-paper-search --dry-run
```

预检通过后，去掉 `--dry-run`、加上 `--changelog "<版本>：更新说明"`，逐个提交。返回 `pending_review` 只表示已提交，不等于已经公开上架，要以控制台显示为准。

## WorkBuddy

在 [WorkBuddy 开放平台](https://open.workbuddy.cn)左侧选 **发布管理 → 技能**，上传 `workbuddy/<技能名>-paid-<版本>.zip`，三个技能分别上传。

- **不要选“专家”入口**。“专家”是一个 Agent 角色包，要求 `.codebuddy-plugin/plugin.json`、`agents/*.md`、512×512 头像和中英文展示文案，结构完全不同；把技能包传到那里会报“未找到 .codebuddy-plugin/plugin.json”。
- 技能包的必填字段按[官方技能文档](https://open.workbuddy.cn/docs/skill)：`description`、`description_zh`、`description_en`、`version`、`author`。展示名虽未标必填，但缺失时实际会解析失败，所以也一并写入。
- 付费资产名称只支持中文、英文字母、数字、`-` 和 `_`，不能含空格或间隔号。构建时校验中英文展示名；当前中文名为“三木学术文档转Markdown”“三木文献精读”“三木文献检索”。后台展示名从包内 `display_name` 解析且只读，改名后需重新上传 ZIP。
- 本次三个付费技能均从“创建”入口重新建立，WorkBuddy 标识为 `sanmu-doc2md-paid`、`sanmu-paper-reader-paid`、`sanmu-paper-search-paid`，原已发布记录保持下架。实测旧免费记录的“更新版本”页不提供付费选项，而创建时沿用旧标识会提示技能已存在；渠道独立标识避免冲突，源码及 SkillHub 标识保持不变。
- `workbuddyVersion` 与 `manifest.json` 的合集版本保持一致，构建检查会拒绝不一致的值。未设置时沿用合集版本。更新已有记录时，平台要求包内版本严格大于当前最新版本。
- 三个新技能统一选择“按月付费”，金额为 `3` 元/月。价格在后台设置，ZIP 不携带定价；保存后核对确认页的“按月付费·3元/月”，再提交审核。
- 解析失败时，先对照官方文档的“技能基础结构”排查；仍无法定位，可发邮件到 openworkbuddy@tencent.com。

## SkillsMP 与 skills.sh

GitHub topics 保留 `agent-skills`，并加上 SkillsMP FAQ 列出的 `claude-skills` 或 `claude-code-skill`。SkillsMP 会自动索引公开仓库，等它同步后到详情页实际核对，不要把 topic 设置成功当作已经收录。

skills.sh 的[合集页面](https://skills.sh/luffysolution-svg/sanmu-skills)通过 `npx skills add` 的安装和匿名遥测自动更新，不需要另外发布 npm 包。
