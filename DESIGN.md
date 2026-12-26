# 三木工作台设计规范

**新增或修改页面先读本文件。** 基线为 2026-12-26。面向在 DSH、ZCode 侧栏和独立浏览器中检索、核验、收藏和解析文献的研究者。首要任务是输入主题或标识符、选择来源、限定年份，随后核对题录。宿主可以随时改变面板宽度、主题和字体。

唯一运行样式源是 [assets/panel.html](assets/panel.html) 的内嵌 CSS。沿用现有原生按钮、表单、通知栏、检索模式、论文卡和单页详情。DSH 的 React 只包裹 iframe，工作台也要能通过 MCP 资源和离线 srcDoc 单独加载。没有组件目录和 React 打包步骤。先复用上述控件，新增复杂能力再按[项目 Skill](.agents/skills/workbench-design/SKILL.md)选库。

## 采用的官方建议

主规范选 **Microsoft Fluent 2 · Layout**。它覆盖桌面工具的紧凑表单、对齐和窗口缩放，4 px 刻度也能保留本项目已有的 4/8/12 px 间距。按可用宽度适配，不套用另一平台的尺寸。下表每行给出实际读取的正文与应用范围。具体取值见下一节。

| 文档和章节（链接即实际 URL） | 官方建议摘要 | 项目应用 |
| --- | --- | --- |
| [Microsoft Fluent 2 Layout · Spacing and proximity / Global spacing ramp](https://fluent2.microsoft.design/layout) | 按 4 px 基准组织间距，相近元素形成语义组 | `--space-1` 到 `--space-6`，筛选、卡片和外边距 |
| [Microsoft Fluent 2 Layout · Applying Fluent spacing / Responsive spacing](https://fluent2.microsoft.design/layout) | 随空间调节组内外距离，列表文字左对齐、图标居中 | `.mode-chip`、`.tab-btn`、`--gutter`、`--panel-pad` |
| [Microsoft Fluent 2 Layout · Grid / Grid anatomy](https://fluent2.microsoft.design/layout) | 用列、栏间距和外侧留白组织内容 | `.app-shell` 定外沿，`.search-layout` 定检索区上限，`.search-filters` 控制表单列距 |
| [Microsoft Fluent 2 Layout · Alignment / Vertical alignment、Horizontal alignment](https://fluent2.microsoft.design/layout) | 让边沿与中心落在可预测的共同轴上 | 同组筛选底边对齐，标题和题录以共同左沿起排 |
| [Microsoft Fluent 2 Layout · Responsive techniques / Reflow](https://fluent2.microsoft.design/layout) | 随窗口宽度重新排列内容，保留访问路径 | 六页签和设置保持一行，窄窗收起文字，筛选由四列重排到两列 |

### 交互与材质

以下只补充分层、材质和交互。尺寸统一使用下节的项目值。Claude 输入区、Google 搜索页是用户指定的视觉参考，具体取舍是本项目的设计判断，不声明遵循两者的官方样式。

| 实际阅读的文档与章节 | 采用的原则 | 在项目中的实现与例外 |
| --- | --- | --- |
| [Apple HIG Layout · Visual hierarchy](https://developer.apple.com/design/human-interface-guidelines/layout.md) | 按意图逐步展示选项，相关信息沿同一边排列 | 首页只有检索框、方式、筛选、提交。题录的批注、更多操作，解析的保存位置和识别选项使用原生 details。没有常驻教程、版本号或示例墙 |
| [Apple HIG Materials · Liquid Glass](https://developer.apple.com/design/human-interface-guidelines/materials.md) | 玻璃用于浮在内容上方的导航和操作层，限制使用面积，尊重降低透明度 | 仅 `.tabs` 和 `#navLens`。表单与长文用实色底。WebGL2 对程序生成的光场折射，叠加轻微色散，没有拷贝或扭曲宿主画面 |
| [Apple HIG Toolbars · Best practices](https://developer.apple.com/design/human-interface-guidelines/toolbars.md) | 将较少使用的操作放进更多菜单 | `.more-actions`、`.run-options` 用单层展开，键盘与触摸均可达。没有需悬停才可用的入口 |
| [Apple HIG Search fields · Best practices](https://developer.apple.com/design/human-interface-guidelines/search-fields.md) | 占位文字说明可以搜索的内容，减少结果页滚动 | `#qSearch` 是自适应高度的多行输入，长英文允许换行。来源可能收费，仅按钮或 Enter 明确提交，中文输入法合成中不提交 |
| [Linear · A calmer interface for a product in motion / What changed in the interface](https://linear.app/now/behind-the-latest-design-refresh) | 低频动作减少视觉竞争，常用动作位置稳定 | `.paper-tail` 只常驻收藏、批注和更多，选中文献才显示批处理。放弃大框套小框、悬浮徽章、装饰性分隔线和成排表情图标 |
| [Fluent 2 React Dialog · Behavior / Dismissal、Accessibility / Dialog focus](https://fluent2.microsoft.design/components/web/react/core/dialog/usage) | 对潜在损失确认，焦点留在弹窗，关闭后回到触发控件 | `#confirmActionDialog` 使用原生模态框，取消先聚焦，Esc 取消，不触发下层详情返回。删除后原触发控件可能已不存在。禁止在 iframe 里调用 window.confirm |
| [Fluent 2 Toast · Behavior / Timed dismissal、Conditional dismissal、Determinate and indeterminate progress](https://fluent2.microsoft.design/components/web/react/core/toast/usage) | 无操作的确认可定时关闭，进度按信息可靠性选择，保留操作入口 | `#bannerBox` 普通成功 7 秒，悬停或聚焦暂停，离开重新计时。错误、打开文件和撤销入口保留到关闭或新消息。未知耗时使用旋转指示，解析有明确页数时显示原生 progress |

## 运行规则与变量

改版基于项目约定及用户《前端界面设计规范》第 1–5 节。以下均为 CSS px。保留宿主主题、图谱语义、原生焦点与已有图标库是项目约定，其余尺寸为本轮试排，不能作为外部系统的默认参数。

| 用途 | 单一来源和试排值 | 适用范围 |
| --- | --- | --- |
| 颜色 | `--bg-primary` #fff、`--bg-secondary` #f5f5f6、`--bg-tertiary` #eef1f5、`--text-primary` #181818、`--text-secondary` #6a6a6a、`--accent` #174fc7 | 中性底，钴蓝仅用于焦点、已改变的筛选、少量主操作和三木题图。成功、警告、错误、图谱关系保留语义色。宿主 `--color-*` 优先。DSH 0.3.0-rc.5 浅色三层同白时，重复的两层回退项目颜色，保持无框输入可见 |
| 字体 | `--font-sans` Geist、Inter、系统字体、中文字体回退，`--font-mono` SF Mono、JetBrains Mono 及系统等宽字体 | 内嵌 @fontsource-variable/geist 6.0.0 拉丁可变字重 100–900，WOFF2 原文件 28,384 字节，[上游及 OFL 1.1](https://github.com/vercel/geist-font)，许可在 HTML 内。DSH 指定字体时优先用宿主值。年份用等宽 |
| 层级 | `--type-caption` 12、`--type-body` 14、`--type-input` 16、`--type-heading` 16、`--type-title` 18 | 注记、正文、检索词、分组标题、品牌与论文标题。正文 400，操作 500，标题 600。宿主和密集图注保留原生尺寸 |
| 栅格 | `--content-max` 1040，`#tab-search` 最大 760，`.tabs` 最大 660、七等列 | 内容区居中，导航六项加设置。空白首页按可用高度增大标识前留白，有题录时缩小。过滤项为一列排序和三列数值 |
| 断点 | 719 及以下为窄窗，359 及以下收窄边距，可见高度 560 起吸顶 | 720 起显示导航图标与文字。窄窗为 368 上限的图标栏，按钮保留中文可访问名称与原生 title。筛选两列。以 iframe 的窗口判定。图谱内部可平移 |
| 留白 | `--space-1/2/3/4/5/6/8` 依次 4、8、12、16、20、24、32，`--gutter` 24、20、12，`--panel-pad` 24 或 12 | 图标与文字 8、输入区内沿 12、组内 16、标识与输入区 32、最近批次前 48。保留图谱内部的坐标和紧凑工具控件例外 |
| 控件和圆角 | `--control-sm` 32、`--control` 36、`--control-lg` 44，`--radius-sm/md/lg` 8、12、16 | 次操作、表单、主动作。触摸放大主要操作。检索区半径 24，箭头直径 44，输入高 44–148。导航 `--glass-radius` 28，活动内沿减 4 |
| 材质与动效 | `--glass-fill/edge/active/shadow`、`--motion` 180ms、`--ease`，透镜阻尼时间 52ms | 常规状态淡入和 3px 位移，按下缩放 .97。导航在支持时模糊 18px，透镜有交互才重绘。无 WebGL2、上下文丢失或减少动态时保留 CSS 选中态。减少透明度或强制色使用实底。正文和图标在 DOM 保持可选、可读，取消闲置循环 |
| 图标与组件 | `.ui-icon` 18、描线 1.5，按下区域独立。Lucide 静态子集 1.96.0 | 保留项目已许可的 SVG。额外库与 React 运行时不适用于离线 iframe。复用原生 popover、details、dialog、progress 与现有通知栏。保留按钮可访问名称，不能只依赖颜色或鼠标悬停 |

## 评估过的其他体系

下列均已读取正文，仅作为选择依据，不导入其尺寸、断点或变量。

- 平台适配见 [Apple HIG Layout · Adaptability、Guides and safe areas](https://developer.apple.com/design/human-interface-guidelines/layout.md)。当前嵌入区由宿主提供可用矩形，无原生刘海或方向锁定，独立全屏原生化时再核对安全区。
- [Material Design 3 Canonical layout examples · Examples / List-detail](https://m3.material.io/foundations/layout/canonical-examples/overview) 经浏览器渲染读取。宽窗可同时排列表和详情。本项目详情含图文与长操作栏，继续沿用单页详情。Compose 指南限 Android，本项目未采用，未核实其实现参数。
- [IBM Carbon Spacing · Spacing scale、Applying spacing](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview)（[原入口](https://carbondesignsystem.com/building-blocks/foundations/spacing/overview) 重定向）和 [Atlassian Spacing · 8 pixel base unit、Space tokens](https://atlassian.design/foundations/spacing/) 用于检查密度与命名。已有 Fluent 映射，不另设同值别名。
- [Ant Design Layout · Adaptation、Grid Unit、Raster](https://ant.design/docs/spec/layout/) 的后台栅格适合更复杂页面，本表单保持按内容分列。

复测命令和验收阈值见[布局检查](tests/zcode-paper-search/check_layout.py)与[项目 Skill](.agents/skills/workbench-design/SKILL.md)。记录变更时区分已渲染视口、模拟宿主、真实宿主和未测系统。
