# 工作台维护与诊断

日常操作见[使用指南](../guide.md)。本页记录实现边界和复测方式。

## 找回论文

在「历史」输入标题、作者、DOI、年份、标签、批注或精读摘要。多个词以空格分开，全部命中才显示。每页 30 篇，选中题名会打开该批次并进入详情，返回后保留搜索结果。清除查找恢复最近的批次。

`manage_runs` 的 `operation=search` 按需读取当前插件数据区的全部 `papers.json`，按论文键去重。缓存位于 MCP 进程内，按文件大小和修改时间失效。每次查询读取当前标签和批注。没有题录的原始片段、其他宿主独立保存的批次和外部笔记文件不在索引内。

## 解析与精读

论文详情的「全文与解析」显示本地 PDF、关联解析稿与精读摘要。解析记录也可快速预览。`manage_doc2md` 的 `action=excerpt` 只接受任务 ID，预览已完成任务主稿开头 24 KiB，识别 Markdown 标题，最多附带两张各不超过 384 KiB 的本地 PNG/JPEG。外部图片与原始 HTML 不执行，工作台可在本地渲染片段中的表格、配图和公式。核对完整稿件仍用 KaTeX 预览或原文件。

精读交接会提示会话在笔记成功生成后调用 `manage_basket`，通过 `action=update_evidence`、`paperKey` 和 `readingNote` 写回最多 4000 字的笔记摘要。空串清除摘要。个人批注 `user_note` 独立保留。若会话未写回，或历史笔记没有论文键，显示未关联。

## 偏好和诊断

同一操作系统用户、相同绝对工作区路径的宿主使用 `~/.sanmu/appearance/<工作区摘要>.json`。可用 `SANMU_PREFERENCES_DIR` 指定其他目录。文件只保存纸色与部分界面的语言选择。旧 localStorage 纸色仍可回退，重新选择后写入工作区配置。英文覆盖导航、快捷键、检索框提示和历史搜索控件，正文及大部分业务界面沿用中文。

在「设置」点击「复制脱敏诊断」，复制当前面板的 JSON。仅包含版本、环境可用性和最近 20 次经 `callTool` 发起的操作名、耗时、状态码。刷新后清空，不含参数、响应正文、路径、论文标题或凭证。轮询和宿主侧日志不在此报告内。

## 手动契约检查

`node tests/harnesses/probe_contracts.mjs` 不带参数只列出选项。选定来源后，每个来源最多一次 GET，超时 8 秒，不重试，不上传文件。真实 API 可能消耗查询配额。脚本只从当前进程环境取凭证，不读取插件私有配置。结果仅输出固定来源名称、状态和 HTTP 状态码。离线回归用 `node --test tests/harnesses/test_probe.mjs`。

| 参数 | 检查内容与输入 |
| --- | --- |
| `openalex`、`semantic` | 固定 DOI 的题名与标识符。可用 `OPENALEX_API_KEY`、`S2_API_KEY` 或 `SEMANTIC_SCHOLAR_API_KEY` |
| `sciverse` | 论文目录字段。读取 `SCIVERSE_API_KEY` 或 `SCIVERSE_API_TOKEN` |
| `easyscholar` | Nature 的期刊指标。读取 `EASYSCHOLAR_SECRET_KEY` |
| `mineru` | 只查已有批次。需要 `MINERU_API_TOKEN` 与 `MINERU_BATCH_ID`，不新建云端任务 |
| `zotero` | 本机 23119 端口的只读分类 API 响应头与数组结构 |
| `dsh` | 读取 `DSH_PACKAGE_JSON` 指向的本机宿主清单，只检查 0.3 系列版本标记。真实宿主 RPC 仍需按 [DSH 矩阵](DSH.md)验证 |

## npm 离线预检

运行 `python distribution/check_npm.py`。它按项目白名单生成临时 TGZ，调用 `npm pack --dry-run --offline --ignore-scripts` 核对包名、版本和文件集合。直接在仓库根运行 npm pack 可能自动收录嵌套目录的额外说明和元数据，发布应使用正式构建生成的版本化 TGZ。

上次公开上传曾返回 E403。正式发布前需单独核对 Registry、包名归属、账号写权限、双因素认证或可信发布配置，并确认目标版本可用。离线校验不验证上述条件，也不会发布。仓库的正式构建与授权要求见[项目记忆](PROJECT_MEMORY.md)。

## 本轮验证与后续范围

2026-12-27 在 Windows、Node 24.24.0、Python 3.13.12 和 Chromium 148.0.7778.96 下完成离线复测。

- 严格 JSDoc 检查覆盖三个模块。编号切片联合检查在临时副本中检出了函数改名和多传入参，能回指源码行号。剩余共享 DOM、事件处理和 `state` 还需要逐步迁移。Ruff 检查限定为 F821、F822 和 F823。
- 13 档布局指标与改动前一致，页面和导航横向溢出均为 0。新用例覆盖 320、390、768、1440 宽，包含 60 节点着色与直接关联、触摸、键盘、合成图片、诊断复制和降低动效。可用 `check_workbench.py` 在 `dist/layout-after/workbench` 重建截图。
- 相同静态面板在 Node 中测量，原始 HTML 619,429 字节，gzip 后 166,949 字节。DSH 资源 JSON 序列化为 UTF-8 后从 653,911 降至 222,630 字节，节省约 66%，未计 RPC 外层封装。MCP 标准资源保留原始 HTML。两套运行文件仍按项目规范入库，生成标记只帮助审查，合并后仍须重新装配。
- DSH 0.3.0-rc.5 官方隔离运行时、Claude 与 Codex 隔离安装通过。桌面 DSH 和 ZCode 的实际 Webview 以及各外部数据源暂未现场验证。没有上传 npm 包或修改公开渠道。
