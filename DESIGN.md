# 三木工作台设计规范

**新增或修改界面先读本文件。** 版本基线为 2026-12-26。服务在 DeepSeek Harness、ZCode 侧栏和独立浏览器里工作的研究者。典型工作区约 640 × 690 CSS px。每次看完一篇论文，研究者需要能回到上次读到的标题，知道当前结果来自哪一次检索，以及下一步会读本地文件、请求外部来源还是写入资料库。

## 先按任务排版

把一个界面缩小看，最先能辨认的应该是研究对象。标题、摘要、作者和检索路径占据最稳定的位置。工具跟随作用对象，低频命令按任务收起。以下是项目决策，适用于窄窗和桌面。

| 到达位置 | 默认看到什么 | 继续操作与返回 |
| --- | --- | --- |
| 检索 | 主题输入、方式、条件、提交和至多三篇最近题录 | 只在明确提交时请求来源。选择来源与年份可收起。打开最近论文再返回，恢复原来的焦点与阅读位置 |
| 结果 | 当前查询与路径入口。一行内检索、筛选和选择。论文按期刊、年份、标题、作者、摘要的顺序排版 | 选中才显示批处理。当前筛选要可见，零匹配可清空。批次命令作用于整次检索，与单篇论文的操作分开 |
| 检索路径 | 当前节点、上一步与下一步 | 展开纵向树，在同一检索下保留多个分支。只连接能确认来源的引文、作者和独立结果，未知父级保留为根。关系图谱继续表达论文之间的关系 |
| 单篇论文 | 返回、完整标题、期刊、作者、主操作和摘要。撤稿与勘误常显 | 按阅读、引文与作者、全文与解析、题录与批注分区。入口以任务命名。一个 PDF 源一行，定位与下载分别注明。作者不设内部滚动条。切换区段不再请求数据 |
| 请求中 | 在发起处读到任务与进度 | 不按时间伪造百分比。超时可恢复，用户离开后返回值不能替换正在看的论文。停止等待与取消远程任务分清楚 |
| 设置 | 本地保存位置、Zotero 和按用途分组的服务。每个服务一行，能读到配置来源 | 进入某一行才出现输入框和获取凭证的链接。收起不丢草稿，明确保存对象与结果。避免在行标题或示例泄漏凭证 |
| 收藏、历史、图谱、解析 | 延用相同的题录、批次或文件语言 | 主要选择靠近内容，批量写入与清理分开。保留现有图谱和时间轴的探索能力，解析仅在需要时展示高级选项 |

### 从词典到验收

本地《AI辅助UI与UX设计专业词汇表（提示词词典）》第一节和第二节是本项目的检查清单。下列映射属于项目判断，适用性由工作台场景决定。

- **邻近性、共同对齐与视觉重量**。同一题录用一条阅读轴。标题允许多行，期刊与年份固定位置。引用计数用等宽数字。日常操作中只留一个高对比主按钮。分隔线只用于区分相邻记录或指示当前选项，正文不叠放灰卡。
- **信息线索、识别与容错**。图标配短名称，术语保留 DOI、PDF、SI、JCR 等学科常用写法。操作文字表明动词和对象。数据来源、警告与不可逆后果不靠颜色或悬停传达。不可逆操作确认，支持撤销的导入保留撤销入口。
- **连续性与反馈**。返回恢复焦点和滚动，同文刷新保留当前区段。可重复操作要防止重复提交、乱序覆盖和旧任务夺取焦点。键盘与指针使用同一行为，中文合成期间不提交，切换和披露立即更新状态。付费查询、文件写入和向会话发送内容需要显式动作。
- **无障碍与降级**。按钮有可访问名称与焦点环，展开状态可读。长标题、长 DOI、英文摘要、空数据、深色、强制色和降低动效都列入验收。小窗优先换行或按组展开，不允许靠横向滚动找批次。触控主目标按 44 CSS px 试排。无真实触觉接口时不模拟震动。
- **交付**。固定长摘要、多作者、多 PDF 与多个分支的数据集，复测同宽视图。截图之外还要验证键盘、焦点、重复提交、超时与权限拒绝。真实 DSH 截图限定插件区域，不记录真实凭证。合成夹具只代表离线交互。

唯一运行样式源是 [assets/panel.html](assets/panel.html) 的内嵌 CSS。复用原生按钮、表单、通知栏、检索模式、论文行和阅读器。DSH 的 React 只包裹 iframe，工作台也要能通过 MCP 资源和离线 srcDoc 单独加载。没有组件目录和 React 打包步骤。先复用上述控件，新增复杂能力再按[项目 Skill](.agents/skills/workbench-design/SKILL.md)选库。

## 采用的官方建议

主规范为 **Microsoft Fluent 2 Layout**，间距管理参考 **Atlassian Spacing**。三木是会嵌入桌面客户端的科研效率工具，研究者需要反复扫描、选文和追踪来源。Fluent 的 4 px 间距、文稿栅格和窗口重排适用于长文和侧栏，也与已有 4、8、12 px 变量相容。Atlassian 为图标、表单和区块提供清晰的间距分级。两者共用同一组本地变量。HIG 和 Material 只补充任务组织与窗口行为。Carbon 和 Ant 用于校对密度与工作区分栏。项目不引入这些体系的运行时代码。

### 六个指定页面的阅读记录

2026-12-26 逐节阅读下列六个页面，包括适用平台说明。表中的数量与比例只描述该页正文。各体系的其他页面不在这份阅读清单中。

| 文档、章节与实读地址 | 提取的原则与数值 | 落点与项目例外 |
| --- | --- | --- |
| [Apple HIG Layout](https://developer.apple.com/design/human-interface-guidelines/layout.md) · Visual hierarchy、Adaptability / Size classes、Guides and safe areas、Platform considerations / macOS | 依任务排序，善用留白与缩进。以可用尺寸而非设备型号判断布局，保留功能与安全区域，避免把关键操作钉在窗口底沿 | [HTML 入口](https://developer.apple.com/design/human-interface-guidelines/layout)。`.tabs` 宽窗转为左栏。宿主给出可用矩形，浏览器外沿另取安全区最大值。正文不采用 tvOS 的列宽和点值 |
| [Material Design 3 · Canonical layout examples](https://m3.material.io/foundations/layout/canonical-examples/overview) · Examples / Feed、List-detail、Supporting pane、Advanced custom layouts / Layering | 经浏览器执行 JS 后阅读全文。紧凑、适中、展开有不同安排，探索列表可与详情并排。约 2∶1 是辅助面板示例。该页没有给出 Web 断点数值 | 桌面 `.reader-queue` 配 `.reader-content`，窄窗只显示当前论文。`.graph-view` 宽时图区与选中文献分栏。未移植 Android Compose 参数 |
| [Microsoft Fluent 2 Layout](https://fluent2.microsoft.design/layout) · Grid types、Responsive design / Breakpoints、Responsive techniques / Re-architect | 文稿单列适合长文。尺寸级别依次为 320–479、480–639、640–1023、1024–1365、1366–1919、1920 起。允许重排列表和详情 | 采用 480 与 1024 两条边界。其余断点按内容需要，见下表。整体宽度以 iframe 为准 |
| [IBM Carbon Spacing](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview) · Spacing scale、Stacking、Designing with space / White space、FAQ | [请求入口](https://carbondesignsystem.com/building-blocks/foundations/spacing/overview) 重定向。px 刻度为 2、4、8、12、16、24、32、40、48、64、80、96、160。组内可密集，整体需要留白，可在断点切换固定步级 | `.task-group` 和 `.paper-card` 的父容器控制节奏。只用项目变量，无第二套数字后缀 |
| [Atlassian Spacing](https://atlassian.design/foundations/spacing/) · 8 pixel base unit、Space tokens、Spacing usage、Layout guidelines / Group by proximity、Use optical adjustment | 以 8 px 为 100%，分 0–8 紧密、12–24 中等、32–80 大区块。对齐按视觉重心微调 | space.050/100/150/200/250/300/400/500/600/800 对应 `--space-1/2/3/4/5/6/8/10/12/16`。共同用于检索、批注、设置和解析。保留项目变量名 |
| [Ant Design Layout](https://ant.design/docs/spec/layout/) · Unified Design Board Dimension、Adaptation、Grid Unit、Raster、Common Scales | 8 单位，1440 画板中的 1168 宽、24 列为示例，固定栏距、内容伸缩。可固定左栏或限制两侧最小留白 | 只借用左右布局思路。桌面 `#mainViewContainer` 固定导航宽，阅读列随窗口伸缩。侧栏无 24 栏栅格 |

### 采用的 Fluent 布局规则

| 文档和章节（链接即实际 URL） | 官方建议摘要 | 项目应用 |
| --- | --- | --- |
| [Microsoft Fluent 2 Layout · Spacing and proximity / Global spacing ramp](https://fluent2.microsoft.design/layout) | 按 4 px 基准组织间距，相近元素形成语义组 | `--space-1` 到 `--space-6`，筛选、卡片和外边距 |
| [Microsoft Fluent 2 Layout · Applying Fluent spacing / Responsive spacing](https://fluent2.microsoft.design/layout) | 随空间调节组内外距离，列表文字左对齐、图标居中 | `.mode-chip`、`.tab-btn`、`--gutter`、`--panel-pad` |
| [Microsoft Fluent 2 Layout · Grid / Grid anatomy](https://fluent2.microsoft.design/layout) | 用列、栏间距和外侧留白组织内容 | `.app-shell` 定外沿，`.search-layout` 定检索区上限，`.search-filters` 控制表单列距 |
| [Microsoft Fluent 2 Layout · Alignment / Vertical alignment、Horizontal alignment](https://fluent2.microsoft.design/layout) | 让边沿与中心落在可预测的共同轴上 | 同组筛选底边对齐，标题和题录以共同左沿起排 |
| [Microsoft Fluent 2 Layout · Responsive techniques / Reflow](https://fluent2.microsoft.design/layout) | 随窗口宽度重新排列内容，保留访问路径 | 桌面竖排导航，侧栏七个入口都显示名称，筛选从四列改排两列 |

### 交互与材质

以下只补充分层、材质和交互。尺寸统一使用变量表中的项目值。Claude 输入区、Google 搜索页是用户指定的视觉参考，具体取舍是本项目的设计判断，不声明遵循两者的官方样式。

| 实际阅读的文档与章节 | 采用的原则 | 在项目中的实现与例外 |
| --- | --- | --- |
| [Apple HIG Layout · Visual hierarchy](https://developer.apple.com/design/human-interface-guidelines/layout.md) | 按意图逐步展示选项，相关信息沿同一边排列 | 首页只有检索框、方式、筛选、提交。题录用带 aria-expanded 的按钮披露批注和操作，解析选项用原生 details。没有常驻教程、版本号或示例墙 |
| [Apple HIG Materials · Liquid Glass](https://developer.apple.com/design/human-interface-guidelines/materials.md) | 玻璃用于浮在内容上方的导航和操作层，限制使用面积，尊重降低透明度 | 仅 `.tabs` 和 `#navLens`。表单与长文用实色底。WebGL2 对程序生成的光场折射，叠加轻微色散，没有拷贝或扭曲宿主画面 |
| [Apple HIG Toolbars · Best practices](https://developer.apple.com/design/human-interface-guidelines/toolbars.md) | 将较少使用的操作放进更多菜单 | `.more-actions`、`.run-options` 按任务展开，键盘与触摸均可达。没有需悬停才可用的入口 |
| [Apple HIG Search fields · Best practices](https://developer.apple.com/design/human-interface-guidelines/search-fields.md) | 占位文字说明可以搜索的内容，减少结果页滚动 | `#qSearch` 是自适应高度的多行输入，长英文允许换行。来源可能收费，仅按钮或 Enter 明确提交，中文输入法合成中不提交 |
| [Linear · A calmer interface for a product in motion / What changed in the interface](https://linear.app/now/behind-the-latest-design-refresh) | 低频动作减少视觉竞争，常用动作位置稳定 | `.paper-tail` 固定阅读、文件、收藏、批注和更多的位置，选中文献才显示批处理。放弃大框套小框、悬浮徽章、装饰性分隔线和成排表情图标 |
| [Fluent 2 React Dialog · Behavior / Dismissal、Accessibility / Dialog focus](https://fluent2.microsoft.design/components/web/react/core/dialog/usage) | 对潜在损失确认，焦点留在弹窗，关闭后回到触发控件 | `#confirmActionDialog` 使用原生模态框，取消先聚焦，Esc 取消，不触发下层详情返回。删除后原触发控件可能已不存在。禁止在 iframe 里调用 window.confirm |
| [Fluent 2 Toast · Behavior / Timed dismissal、Conditional dismissal、Determinate and indeterminate progress](https://fluent2.microsoft.design/components/web/react/core/toast/usage) | 无操作的确认可定时关闭，进度按信息可靠性选择，保留操作入口 | `#bannerBox` 普通成功 7 秒，悬停或聚焦暂停，离开重新计时。错误、打开文件和撤销入口保留到关闭或新消息。未知耗时使用旋转指示，解析有明确页数时显示原生 progress |

### 本轮界面规则的出处

| 读过的文档与章节 | 规则摘要 | 对应组件与取舍 |
| --- | --- | --- |
| [Apple HIG Disclosure controls · Best practices](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls.md) | 高频任务常显，细节在需要时展开 | 结果行保留阅读、收藏等入口，次操作分组展开，筛选条件按需展示 |
| [Apple HIG Menus · Labels、Organization](https://developer.apple.com/design/human-interface-guidelines/menus.md) | 动词标明后果，相关命令同组，高频在前 | 单篇展开项按查文献、文件和整理区分，禁止把排除与下载连续摆成相同按钮 |
| [Fluent 2 Tree · Item types、Behavior / Navigation、Layout / Indentation](https://fluent2.microsoft.design/components/web/react/core/tree/usage) | 父子层级表达归属，可从节点前往对应内容 | `#runSessionNavBar` 表达有来路的检索分支，缩进适配侧栏，使用可点击的原生控件 |
| [Apple HIG Progress indicators · Best practices、macOS](https://developer.apple.com/design/human-interface-guidelines/progress-indicators.md) | 进度要准确，停滞时说明任务和应对方法。局部任务可在控件附近反馈 | 引文和作者请求显示等待状态，有真实总页数才显示解析进度 |
| [Fluent 2 Accordion · Behavior / Closed by default、Multiple open items、Layout、Content](https://fluent2.microsoft.design/components/web/react/core/accordion/usage) | 默认收起，标题说明内容，相关项按使用场景决定能否同时展开 | `#configPanel .config-item` 整行可展开，编辑目标清晰，离线原生 details 实现 |

## 运行规则与变量

改版基于项目约定及用户《前端界面设计规范》第 1–5 节。以下均为 CSS px。保留宿主主题、图谱语义、原生焦点与已有图标库是项目约定，其余尺寸为本轮试排，不能作为外部系统的默认参数。

| 用途 | 单一来源和试排值 | 适用范围 |
| --- | --- | --- |
| 颜色 | `--bg-primary` #fff、`--bg-secondary` #f5f5f6、`--bg-tertiary` #eef1f5、`--text-primary` #181818、`--text-secondary` #6a6a6a、`--accent` #174fc7 | 中性底，钴蓝仅用于焦点、已改变的筛选、少量主操作和三木题图。成功、警告、错误、图谱关系保留语义色。宿主 `--color-*` 优先。DSH 0.3.0-rc.5 浅色三层同白时，重复的两层回退项目颜色，保持无框输入可见 |
| 字体 | `--font-sans` Geist、Inter、系统字体、中文字体回退，`--font-mono` SF Mono、JetBrains Mono 及系统等宽字体 | 内嵌 @fontsource-variable/geist 6.0.0 拉丁可变字重 100–900，WOFF2 原文件 28,384 字节，[上游及 OFL 1.1](https://github.com/vercel/geist-font)，许可在 HTML 内。DSH 指定字体时优先用宿主值。年份用等宽 |
| 层级 | `--type-caption/meta/body/reading/input/heading/title/display` 依次 12、13、14、15、16、16、18、24 | 计数、元信息、正文、摘要、输入、分组、论文列表标题和阅读标题。正文 400，操作 500，标题 600。长文上限 76ch，行高 1.8。内容可换行 |
| 主栅格 | `--rail` 188、`--column-gap` 32、`--reading-max` 760、`--content-max` 1040 | 主视图整体居中，图谱可用更宽工作区，文献切换区 `--index-size` 288，与正文相隔 48。侧栏导航上限 `--nav-max` 660，七等列 |
| 断点 | CSS 查询按 360、480、520、720、1024 分段。低于 560 高不吸顶。图谱另有 31rem 容器断点 | 360 以下缩小外沿，480 以下图标与名称分两行。520 以下路径栏、动作组与解析字段重排，720 以下检索筛选两列。1024 起采用左栏和双栏阅读，窄窗保留单篇与返回。360、520、720、560 和容器阈值是项目试排值 |
| 留白 | `--space-1/2/3/4/5/6/8/10/12/16` 为 4、8、12、16、20、24、32、40、48、64。外沿 `--gutter` 24 / 20 / 12，`--panel-pad` 24 / 12 | 图标与文字 4 或 8，表单与动作组 12–20，论文间留白每侧 24，检索预览前 48。由父容器负责 gap，图谱内部坐标保留独立算法 |
| 控件 | `--control-sm/control/control-lg/control-touch` 为 32、36、44、48；`--field-min/base` 为 112、160 | 次操作、常规表单、主操作、窄窗导航。字段最小宽与批注伸缩基准分开。320 窄窗七列受限时单列宽约 41，入口高度 48，保持文字和键盘名称 |
| 圆角与图标 | `--radius-xs/sm/md/lg/xl/pill` 为 4、8、12、16、24、999；`--icon-sm/icon/icon-lg/icon-empty` 为 16、18、22、28 | 时间轴、字段、小组、设置列表、检索区和全圆按钮。玻璃导航半径 `--glass-radius` 28，内沿减 4。图标随控件用途，触控区由外层定义 |
| 限高与反馈 | `--query-max` 148、`--preview-max` 360、`--toast-max` 360、`--dialog-max` 560、`--canvas-min/max` 14rem / 32rem | 长检索词、文件片段、非阻塞提示、确认对话框和图谱。引文请求在 300ms 后显示等待状态，1 秒更新一次耗时。停止等待只解除本地请求与显示，远程已派发任务可能继续，稍后查看历史。路径关系仅在面板挂载期间保留 |
| 材质与动效 | `--glass-fill/edge/active/shadow`、`--motion` 180ms、`--ease`，透镜阻尼时间 52ms | 常规状态淡入和 3px 位移，按下缩放 .97。导航在支持时模糊 18px，透镜有交互才重绘。无 WebGL2、上下文丢失或减少动态时保留 CSS 选中态。减少透明度或强制色使用实底。正文和图标在 DOM 保持可选、可读，取消闲置循环 |
| 图标与组件 | `.ui-icon` 18、描线 1.5，按下区域独立。Lucide 静态子集 1.96.0 | 保留项目已许可的 SVG。额外库与 React 运行时不适用于离线 iframe。复用原生 popover、details、dialog、progress 与现有通知栏。保留按钮可访问名称，不能只依赖颜色或鼠标悬停 |

## 变更与验收

1. 先查本文件及所改组件的现有实现。共同尺寸只在 `:root` 或主题与断点覆盖处定义。新增用途说明单位、组件和例外。断点按媒体或容器查询，图谱坐标、描边宽度、焦点外沿、阴影与动画位移单独处理。
2. 运行[变量检查](tests/zcode-paper-search/check_design.py)、[跨视口检查](tests/zcode-paper-search/check_layout.py)和[真实组件的合成数据检查](tests/zcode-paper-search/check_reader.py)。三项进入 CI，尺寸检查覆盖样式表和模板内联样式中固定 px、rem 的常见尺寸属性。检查器内的 LEGACY 列表只登记本轮之前的历史渲染器尺寸，新增固定值会失败，历史模板应在对应页面重写时逐步清零。相对列宽和运行时几何还要目检。
3. 按[项目 Skill](.agents/skills/workbench-design/SKILL.md)渲染同宽前后图。检查首屏、换行、文字对比、键盘、异常恢复、移动适配与横向溢出。失败时修正、同条件复测。记录宿主、版本、未验证的平台与外部服务。
