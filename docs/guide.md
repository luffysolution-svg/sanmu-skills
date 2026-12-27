# 三木科研工作台使用指南

[返回首页](../README.md) · [更新记录](../CHANGELOG.md) · [操作动图](showcases/workbench/tour.gif)

## 只装了技能，先试什么

WorkBuddy、Codex、DeepSeek Harness 和 Claude Code 等客户端的技能目录和权限设置各不相同。以下按当前会话的实际能力选用。插件市场或侧栏入口不影响独立脚本的使用。

1. **导入整个目录**。使用客户端支持的技能导入，或把单技能 ZIP 解压到以技能名命名的目录。确认这一层直接包含 `SKILL.md`、`scripts/`、`references/` 以及随包提供的依赖文件。重载会话，确认助手能按名称找到技能。若无法自动匹配，直接说“用 sanmu-paper-reader 解释这张图”。
2. **做一次最小检查**。请助手确认能否读取输入、写入项目目录并执行命令。脚本位于技能安装目录，输出留在个人项目目录。让助手使用本次实际加载的版本，不从其他客户端的缓存找脚本。只读文本也能做精读，不需要先部署整套工具。
3. **按任务试用**。检索可说“用 sanmu-paper-search 检查环境，不联网”，或“只用 Crossref 查五篇论文”。精读可说“只看附件第 4 图，标明哪些结论无法从这张图确认”。转换可说“用 sanmu-doc2md 在本机转换 paper.pdf，保留页码映射，不允许上传”。
4. **区分安装和运行条件**。无终端权限时，助手可基于已经可读的正文、图片或题录组织答案。无法自动提取文件、访问网络或写入的部分应明确说明。只在需要时安装对应依赖。已有工作台历史、侧栏和跨会话回填需要完整插件。

| 已安装的技能 | 首次执行检查（在对应技能目录） | 说明 |
| --- | --- | --- |
| 检索 | `python scripts/paper_search.py doctor` | Python 3.10+ 标准库。未配置付费服务时也可使用公开来源 |
| 精读 | `python scripts/evidence_tools.py --help` | 仅在需要运行证据脚本时检查。PDF 探查与图像操作见[精读指南](../skills/sanmu-paper-reader/README.md) |
| 转换 | `python scripts/extract_local.py --help` 和 `python scripts/doctor.py` | 若没有提取脚本，先核对技能版本和目录。依赖准备见[首次配置](../skills/sanmu-doc2md/references/setup.md) |

如果升级后仍使用旧指令，先检查客户端实际加载的路径与 `metadata.version`。如果同时发现两个同名技能，先让助手列出各自的来源路径和版本，保留有本地修改的副本。在客户端中只启用需要的那份。对照当前目录的脚本帮助，避免混用不同版本的说明和脚本。

## 完整工作台的第一次检索

1. **检索**　输入英文主题词，或切换到标识符、作者等方式。展开「筛选」查看来源、年份和每源条数。可以先试 Crossref，生物医学方向也可使用 Europe PMC。查询有配额限制，来源超时、限流和零条结果要分别看。
2. **阅读**　点题名看摘要。在「引文与作者」选参考文献或施引文献。前者追溯研究基础，后者看后续工作。回到「结果」展开「检索路径」，可以在不同分支之间返回。关系图谱还可切到时间轴。
3. **找全文**　在「全文与解析」确认 PDF 来源。已有下载时先核对 DOI 和题名，补充材料（SI）要和同一篇主文配对。只有摘要时，请助手注明阅读范围。
4. **转换**　从「解析」选择本地文件或 Zotero 附件。文字型 PDF 先试本地提取 `local_fast`，已有 MinerU 原始结果可选 `existing_raw`。扫描件通常需要 OCR。云端 MinerU 会上传文件并消耗额度，先确认允许上传。
5. **精读**　请助手“逐项解释图 4，列出原页、实验条件和对照组，把作者结论与推测分开”。支持草稿追加的 DeepSeek Harness 会把请求放入输入框，检查后再发送。若提示已复制，请粘贴到目标会话。精读摘要与个人批注分别保存。
6. **找回记录**　在「历史」用题名、作者、DOI、标签或批注搜索当前数据目录。多词用空格分隔。选中题名返回原批次。下次补搜时可以让助手对比两次检索，保留旧记录。

![论文阅读队列与正文](showcases/workbench/desktop.png)

## 收藏、导出与 Zotero

- 需要批量处理时，先在列表选中论文。题录可按用途导出 RIS、BibTeX、CSV 或 Markdown，关系图可导出 SVG。
- 收藏和批注保存在工作台。写入 Zotero 前，启动本机 Zotero 8 或更新版，核对目标库、分类与条目，并按提示授权。写入后回读确认。只有本插件创建且提供撤销入口的条目可从相应记录撤销。
- 备份和恢复前先核对范围。单独保留原始 PDF、SI、笔记与输出目录。迁移后检查文件路径和各服务的凭证状态。

## 快捷键

| 按键 | 操作 |
| --- | --- |
| `j` / `k` | 在结果、收藏或阅读队列中移到下一篇或上一篇 |
| `Enter` / `s` | 打开当前标题 / 在列表切换收藏 |
| `/` / `?` | 回到检索 / 显示快捷键 |
| `Esc` | 关闭当前弹层或返回列表 |

输入框编辑时保留正常打字操作。设置中的暖纸、石墨、月白和松烟可按工作区保存。部分控件支持英文。若系统开启减少动态效果，导航会保留选中状态。

## 安装与升级

[安装表](../README.md#安装)列出各客户端的首选方式。更新前检查自己的安装来源和本地修改，保留工作区、数据目录与配置。在原渠道更新，重开会话后检查插件版本。单独安装的技能需要分别更新。近期版本的 `SKILL.md` 可查看 `metadata.version`。

- **DeepSeek Harness**　桌面端用「插件 → 添加插件」管理内置的 `desktop` 配置。可输入 `sanmu-skills`、`github:luffysolution-svg/sanmu-skills` 或下方的完整 TGZ 地址。桌面插件安装器不接受 ZIP。旧版 `dsh-plugin-sanmu-sidebar` 保持禁用。其他已有配置可用 `dsh plugin --profile <配置名> add sanmu-skills`。
- **Claude Code / Codex / Pi**　更新原插件并重新加载会话。Claude Code 也可先执行 `claude plugin marketplace add luffysolution-svg/sanmu-skills`，再运行 `claude plugin install sanmu-skills@sanmu-skills`。Pi 也可使用 `pi install git:github.com/luffysolution-svg/sanmu-skills`。
- **通用 MCP 客户端**　下载[完整合集 ZIP](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) 并解压。添加 stdio 服务，命令为 `node`，两个参数依次为 `<解压目录>/scripts/sanmu.mjs` 的绝对路径和 `mcp`。服务名可用 `sanmu`。只配置 MCP 时，客户端需另行发现技能目录。

```text
https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz
```

在完整插件根目录运行以下命令。前两条只查看状态，第三条提前安装私有依赖，第四条手动打开浏览器工作台。

```sh
node scripts/sanmu.mjs --version
node scripts/sanmu.mjs doctor
node scripts/sanmu.mjs setup
node scripts/sanmu.mjs panel
```

## 配置与排错

| 遇到的情况 | 建议操作 |
| --- | --- |
| 不确定要填哪些 Key | 在「设置」按需配置。先查看来源状态，测试单个通道会访问相应服务。检索增强、期刊分区或云端 OCR 需要各自账号和额度，详见[检索来源](../skills/sanmu-paper-search/references/setup.md)与[解析配置](../skills/sanmu-doc2md/references/setup.md)。 |
| 解析卡住或超时 | 先看原任务进度。停止等待后远端可能仍在运行。需要停止解析时对该任务操作，能续传时继续原批次，避免重复上传。 |
| 预览只有部分内容 | 快速预览显示片段。打开完整 Markdown 或本地 KaTeX 预览，回到 PDF 核对图号、单位和公式。 |
| 首次依赖下载失败 | 使用 `SANMU_PYTHON` 指定 Python。默认源不可用时会尝试国内 HTTPS 镜像，可用 `SANMU_PIP_INDEX_URL` 与 `SANMU_NPM_REGISTRY` 指定源，或用 `SANMU_DISABLE_MIRROR_FALLBACK=1` 关闭回退。`SANMU_NO_AUTO_SETUP=1` 关闭自动准备。 |
| 换客户端后找不到历史 | 核对当前工作区和数据目录。`SANMU_DATA_DIR` 可指定数据目录。切换前保留旧目录，先确认原数据的位置。 |
| 需要反馈 | 在「设置」复制脱敏诊断，附客户端和插件版本、具体操作与报错。粘贴前再检查是否含私人信息。 |
