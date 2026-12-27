# 可选的工作台操作

仅使用当前会话实际列出的工具与参数。单装技能不提供这些工具。没有工具时回到独立流程，不猜测注册前缀或其他技能的路径。

完整插件安装时，三个技能和辅助脚本全部随包提供。包根目录的 `node scripts/sanmu.mjs reader <evidence|topic|si-probe|extract-si|crop|benchmark> ...` 对应[独立脚本](tools.md)与[主题索引](topic-reading.md)中的工具，自动使用私有 Python 环境并在图像操作首次使用时准备依赖；先确认本技能目录上两级存在 `scripts/sanmu.mjs`。按当前宿主提供的工具名使用文献检索、文件和 Zotero 能力。收到工作台精读交接时，先核对论文标识、主文与 SI 的实际路径和可读性。切换工作区后重新确认相对路径。只有题录或摘要时明确阅读范围，避免声称已核对全文。

工作台交接按当前宿主提供的 MCP 工具处理，独立安装可直接读用户给出的文件。

1. 在原工作区按 `runId` 和 `paperKey` 核对题名、DOI 与附件。若只有解析任务号，先用 `manage_doc2md` 的 `status` 确认产物。`excerpt` 只用于定位，不能据此声称已精读全文。
2. 读长文本时用 `read_run_file` 的 `relativePath`，把返回的 `nextOffset` 作为下一次 `offset`。图表、公式和实验条件回到原页核对。分别列出主文与 SI 的已读范围。
3. 工作台请求回填时，在笔记成功生成且论文键已确认后，用 `manage_basket` 的 `action=update_evidence`、`paperKey`、`readingNote` 保存不超过 4000 字的摘要。保留个人批注 `user_note`，不要用空摘要清除已有记录。写回失败时保留本地笔记并说明情况。
