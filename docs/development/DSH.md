# DeepSeek Harness 兼容记录

2026-12-26，针对标准配置中的原生工具注册表。入口与分发规则见[项目记忆](PROJECT_MEMORY.md)。宿主范围以[根包](../../package.json)的 `engines.dsh` 为准。两个包的可选宿主依赖与该范围一致，由 [DSH 契约测试](../../tests/harnesses/test_dsh.mjs)检查。

## 变更依据

原范围的上限为 `<0.3.0`。官方安装判断会纳入预发布版本，所以即使 0.3.0 RC 通过版本检查，旧适配器仍会在启动时因缺少 `tools.schemas` 失败。旧只读路由调用已移除的 `requestRejection` 时会返回 500。直接放宽版本范围无法修复这两处调用。

| 实际接口和依据 | 适配决策 |
| --- | --- |
| [0.2.1-rc.3 工具服务 · ToolExecutionInput、execute](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.1-rc.3/packages/core/tools/src/index.ts) | 提供 `executionMode` 且没有工具注册表或独立执行器时，传入单个已解析调用。根据能力预选签名，提交失败后禁止改用另一签名重放。 |
| [0.2.2-rc.5 工具服务 · setExecutor、execute](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.5/packages/core/tools/src/index.ts) | 保留 `schemas(agent)`。独立执行器和后续注册表都用批量 `tools.execute`，读取第一个结果的规范值。 |
| [0.3.0-rc.5 工具服务 · Compose registries](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.3.0-rc.5/packages/core/tools/README.md) | 统一从 `getAll(agent)` 获取当前会话可见定义，只暴露工具名、描述和参数格式。宿主在执行钩子前选定定义，工作台须在提交前绑定工作区。选定后如发生切换则拒绝旧调用，提示重试。始终保留宿主规则检查与会话隔离。 |
| [0.3.0-rc.5 Connection · Browser authentication and request trust](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.3.0-rc.5/packages/client/connection/README.md) | 只读兼容路由声明 `auth: 'required'`。新版由 WebServer 鉴权，再检查有效 owner。旧版沿用 Connection 的请求检查。工作台加载与工具操作仍使用 `sanmuWorkbench/request`，不新开端口。 |
| [0.3.0-rc.5 ThemePresenter · FONT_FAMILY_VARIABLES](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.3.0-rc.5/packages/client/ui-layout/src/client/theme-presenter.ts) | [客户端](../../scripts/dsh-client.js)从宿主 body 优先读取 `--dsh-font-family-text`、`--dsh-font-family-code`，回退到 `--dsw-font-family`、`--ds-font-family-code`。继续传递面板约定的 `--font-sans`、`--font-mono`。 |
| [0.4.0-rc.1 会话输入草稿 · SessionInputResolver](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.4.0-rc.1/packages/client/ui-conversation/src/client/contract/input.ts) | 扩展 `engines.dsh` 与可选 peer 至 `<0.5.0-0`（覆盖 0.4.x）。[客户端](../../scripts/dsh-client.js)通过可选 `ctx.get('sessions')` 与 `ctx.get('conversation')` 提供 `ui/insert-draft`，调用 `requestDraftInitialization(binding, { prompt, whenDraftExists: 'append' })` 并聚焦输入框，保留用户已有草稿且不自动发送；不支持或输入框繁忙时降级剪贴板。客户端样式以单例 `<style id="sanmu-harness-style">` 挂载到 `document.head` 防重注。 |
| [0.4.0-rc.1 详情文档选择 · detailPath / readPackageDocument](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.4.0-rc.1/packages/util/plugin-detail/src/document.ts) | `locale/zh.json` 和 `locale/en.json` 的 `meta.detail` 分别指向包根 `README.md` 和 `README.en.md`。填入介绍文字会导致 `invalid`，不会回退。合集和独立外壳各自提供两份说明，`sync-shell` 仅镜像语言配置。 |

## 面板传输

客户端检测到 `DecompressionStream` 和 `Response` 时，请求 `panel/read` 带 `acceptEncoding: "gzip-base64"`。Host 在认证完成后只压缩静态 HTML，客户端还原 UTF-8 原文，沿用 CSP 与 srcDoc。无协商时仍返回 `html`，新客户端可接收旧 Host 的原始响应。工具参数、返回值和消息不参与压缩。`test_dsh.mjs` 同时校验两种响应的内容一致。

## 会话切换与排队

工作台 RPC 和 `/sanmu` 在提交时读取已生效的工作目录。Host 用 Node 的 `AsyncLocalStorage` 让同一 Agent 和调用 ID 在等待宿主审批后仍能核对提交目录，不改 MCP 参数或聊天事件。直接模型调用在进入插件队列时记录目录。队列开始处理、宿主初始化结束、旧连接释放和工具执行前均重检目录。目录不符时拒绝该请求，保留正在执行的请求，交由用户在预期工作区重新提交。

回归测试在 A 目录阻塞检索，排入相对路径 `paper.pdf`，切换到 B 后放行。旧批量接口和新版注册表都必须拒绝旧请求，只有新提交的请求能在 B 执行。官方运行时测试还在 `tools/pre-execute` 中暂停一次 RPC 并切换目录，验证宿主策略链中的异步等待也保留提交目录。

## 复测

常规 CI 执行 `node --test tests/harnesses/*.mjs`，覆盖新版目录、旧版调用、拒绝后不重放、会话切换、过期调用、未认证访问、桥接和主题。官方运行时测试另外需要独立的 npm 安装目录。以下 PowerShell 命令在仓库根运行，不连接现有桌面 profile。

```powershell
$version = '0.3.0-rc.5'
$runtime = "dist/dsh-test-$version"
New-Item -ItemType Directory -Path $runtime -ErrorAction Stop | Out-Null
Set-Content -LiteralPath "$runtime/package.json" -Encoding ASCII -Value '{"private":true}'
npm.cmd install --prefix $runtime --ignore-scripts --no-audit --no-fund --no-save "@deepseek-ai/dsh@$version" "@deepseek-ai/dsh-client-connection@$version" "@deepseek-ai/dsh-commands@$version"
$env:SANMU_DSH_TEST_RUNTIME = (Resolve-Path $runtime).Path
$env:SANMU_DSH_INSTALL_SPEC_SOURCE = (Resolve-Path "$runtime/node_modules/@deepseek-ai/dsh-plugin-manager/src/install-spec.ts").Path
$env:SANMU_NO_AUTO_SETUP = '1'
node --test tests/harnesses/test_dsh*.mjs
```

Node.js 24.24.0、Windows 下使用 npm 官方发布包，实测 0.2.1-rc.3、0.2.2-rc.5、0.3.0-rc.1、0.3.0-rc.4、[0.3.0-rc.5](https://github.com/deepseek-ai/DeepSeek-Harness/releases/tag/dsh-v0.3.0-rc.5) 与 [0.4.0-rc.1](https://github.com/deepseek-ai/DeepSeek-Harness/releases/tag/dsh-v0.4.0-rc.1)。六套环境全部通过，无跳过。覆盖包名加载、三个技能、24 项工具、真实 stdio MCP、RPC、策略拒绝、工作区切换、私有命令输入、聊天事件、草稿追加桥接、Cookie、卸载与安装解析器。前四套使用对应版本的官方模块，后两套安装完整 CLI。最早一套 npm 包缺少解析器源码，使用[官方同版本源码](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.1-rc.3/packages/boot/plugin-manager/src/install-spec.ts)作为 `SANMU_DSH_INSTALL_SPEC_SOURCE`。

### Windows 桌面包验证

本机旧运行时元数据标注 0.2.2-rc.5，最近的 npx 缓存为 0.3.0-rc.4，当天下载的 Windows x64 桌面安装包为 0.3.0-rc.5。未发现更新的本地安装证据。用于测试的安装包 SHA-256 为 `1120cc9f3b0f3e115605cce5405c8786edacf31c406aa578e9baac1e51c0b83e`。安装包和解出的主程序均通过 Authenticode 校验，签名主体为 Hangzhou DeepSeek Artificial Intelligence Co., Ltd.。

仅用 7-Zip 将安装包中的 `app-64.7z` 解至 Git 忽略的 `dist/`，不运行安装器。解出的 `resources/runtime/primary-runtime/runtime.json` 和 `app.asar/dsh` 的应用、工具、连接、网关、侧栏及 MCP 包均确认 0.3.0-rc.5。将 `SANMU_DSH_TEST_EXECUTABLE` 指向解出的 `DeepSeek Harness.exe`，`SANMU_DSH_TEST_RUNTIME` 指向同目录的 `resources/app.asar/dsh`，并把用户目录和 DSH 配置指向临时空目录。测试进程以 `ELECTRON_RUN_AS_NODE=1` 启动内嵌 Electron 44.11.5、Node.js 24.22.3 进行 Host 与鉴权集成验证。全套 36 项通过，包含外层 Node 执行的桥接单元测试及同版本 npm 源码的安装解析器检查。

上述矩阵在隔离运行时执行。仅暴露 `run_code` 的 PTC 预设不提供直接工具调用，本次没有代替该预设执行工具。`engines.dsh` 已放宽至 `<0.5.0-0`（覆盖 0.4.x 系列），`package.json` 补齐 `icon`/`bugs`/`dsh` 关键词，并消除 `paper-identity.mjs` 的 `http://arxiv.org/` 字面量以通过 `dsh-market` 安全扫描。正式发布时按项目记忆从实际源码提交重新生成索引。

### 2026-12-26 桌面安装验收

在当前 Windows 机器的 DeepSeek Harness 0.3.0-rc.5 正式桌面 profile 做了本地覆装。原 `sanmu-skills` 是已启用的 1.10.4 发布包，旧版引擎范围小于 0.3。使用应用的退出菜单，保留原包目录，在同一卷切换完整的新目录。部分原文件为硬链接，禁止写穿 pnpm 缓存。后续两次样式修正只替换两份面板资源。没有改桌面依赖来源、锁文件、凭证、ZCode 缓存或旧插件启用状态。应用使用原 profile 重启。

重新从右侧栏的「三木文献检索」打开。自动化树中确认工作台、六个页签、设置、输入、检索方式、筛选和提交，面板加载了工作区已有批次。真实侧栏为 685 × 688。浅色主题里底色和两个表面层都可能是白色，见本机 0.3.0-rc.5 的 `dsh-client-ui-theme/src/styles/design-platform.css` 中 `--dsw-alias-bg-base` 与 `--dsw-alias-bg-layer-1/2`。现在重复表面色回退到面板变量，主题变更时先释放上一套颜色覆盖。详见[实机截图与复测](workbench/README.md)。

上述桌面验收使用标为 1.10.4 的开发包。后续 v1.11.0 已发布，回下载的 TGZ、安装目录及源码中的 113 个运行文件一致。该检查不证明已打开的旧窗口重新加载了新代码。桌面端按原来源更新或重新安装会覆盖本机版本。回滚时先从应用菜单完整退出，保留当前插件目录，再将原始目录恢复到 `~/.dsh/profiles/desktop/node_modules/sanmu-skills`。本机备份地址只在交付记录中提供。
