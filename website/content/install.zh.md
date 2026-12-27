# 在 DeepSeek Harness、Codex 和 Claude Code 安装三木

需要侧栏、历史记录、Zotero 或 24 个 MCP 工具，安装完整插件。只想让助手查文献、转换或精读，可以单装一个技能。每个客户端选择一种安装方式，避免重复加载。

## DeepSeek Harness {#deepseek}

1. 在桌面端打开「插件 → 添加插件」，输入下面的包名并启用。
2. 进入会话，展开右侧栏，在「开始」选择「三木文献检索」。已有会话也可用标题栏入口。
3. 展开「筛选」，选择 Crossref，搜索一个英文主题。能看到题名、年份和 DOI，就可以开始[追踪引文](https://luffysolution-svg.github.io/sanmu-skills/search/)。

```text
sanmu-skills
```

**发现页搜不到？** 直接按包名安装即可。想从「发现」查看三木，可按 [DeepSeek 官方说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.md) 启用实验性插件「自定义插件索引」，再添加以下索引源。这是项目维护的独立索引。

```text
https://raw.githubusercontent.com/luffysolution-svg/sanmu-skills/main/distribution/deepseek/index.json
```

## Codex {#codex}

在支持插件市场的 Codex CLI 运行以下命令。重新打开会话，请助手调用 `open_panel`，打开它返回的本机链接。

```sh
codex plugin marketplace add luffysolution-svg/sanmu-skills
codex plugin add sanmu-skills@sanmu-skills
```

## Claude Code 与 Pi {#claude}

在 Claude Code 中，先添加仓库市场，再安装插件。重新打开会话并让助手调用 `open_panel`。

```sh
claude plugin marketplace add luffysolution-svg/sanmu-skills
claude plugin install sanmu-skills@sanmu-skills
```

Pi 1.4 或更高版本可运行 `pi install npm:sanmu-skills`。如果只想在浏览器体验工作台，在终端运行下方命令，使用完毕按 Ctrl+C 停止进程。独立运行需要 Node.js 22.20+ 和 Python 3.10+。从 Git 安装还需要 Git。

```sh
npx --yes sanmu-skills panel
```

## 只安装一项技能 {#skills}

从 [GitHub Release](https://github.com/luffysolution-svg/sanmu-skills/releases/latest) 下载单项 ZIP，解压到客户端支持的技能目录。保留同一层的 `SKILL.md`、`scripts/` 和 `references/`。也可用支持的安装器运行下方命令，把最后一项换为 `sanmu-doc2md` 或 `sanmu-paper-reader`。

```sh
npx skills add luffysolution-svg/sanmu-skills --skill sanmu-paper-search
```

重载会话，请助手说明加载的技能路径和版本，再核对目录下 `SKILL.md` 的 `metadata.version`。客户端需要允许读文件和运行相关命令。单技能不会注册 MCP 服务或安装侧栏。

## 如何升级或排查旧版本？ {#update}

从原渠道升级。DeepSeek 插件页可检查更新，镜像延迟时可指定 `sanmu-skills@{{version}}`，也可复制[固定 TGZ 链接](https://github.com/luffysolution-svg/sanmu-skills/releases/latest/download/sanmu-skills.tgz)到添加插件窗口。不要在这里使用 ZIP。

如果助手仍引用旧脚本，请先检查是否存在同名副本。保留有本地修改的目录和数据，再停用不需要的副本。曾安装旧侧栏 `dsh-plugin-sanmu-sidebar` 的用户请保持其禁用。
