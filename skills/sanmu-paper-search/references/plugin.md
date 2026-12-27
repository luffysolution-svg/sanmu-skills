# 可选的工作台操作

仅使用当前会话实际列出的工具与参数。单装技能不提供这些工具。没有工具时回到独立流程，不猜测注册前缀或其他技能的路径。

完整插件优先使用当前宿主登记的 MCP 工具。按工具名和参数选择，勿拼接固定前缀。用户要交互筛选时调用 `open_panel`。DeepSeek Harness 使用原生侧栏，终端宿主按工具返回的本机链接打开。用户只要检索结果时直接调用检索工具。查询超时或停止等待后，先核对历史批次，尤其避免重复计费。

先分清用户要重新联网检索，还是找回已有论文。

- 找旧记录用 `manage_runs` 的 `operation=search` 和 `query`，按标题、作者、DOI、标签或批注查当前数据目录。用 `load` 打开命中的 `runId`，用 `diff` 对比 `beforeRunId` 和 `afterRunId`。不要为了找回批次重跑外部检索。
- 新检索用 `search_papers`，按标识符核对单篇用 `lookup_paper`，从论文扩展用 `explore_related`，按作者查找用 `search_author`。读取各来源的实际状态。`doctor_status` 的 `testChannel` 会向指定服务发送请求，普通自检省略它。
- 全文与附件用 `resolve_oa_and_pdf` 核对实际获取结果。交给解析或精读时保留批次、`paperKey`、DOI、主文与 SI 的实际路径。收藏与批注可由 `manage_basket` 管理，导入 Zotero 前单独确认目标库和分类。

整理文献库前核对目标库和授权范围。`zotero_library` 可查分类、查询条目、更新元数据、加笔记和建分类。其他操作先检查宿主是否提供相应接口。写后回读，不能直接修改数据库或 storage 文件名。
