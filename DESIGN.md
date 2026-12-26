# 三木工作台设计规范

**新增或修改页面先读本文件。** 基线为 2026-12-26。面向在 DSH、ZCode 侧栏和独立浏览器中检索、核验、收藏和解析文献的研究者。首要任务是输入主题或标识符、选择来源、限定年份，随后核对题录。宿主可以随时改变面板宽度、主题和字体。

唯一运行样式源是 [assets/panel.html](assets/panel.html) 的内嵌 CSS。沿用现有原生按钮、表单、通知栏、检索模式、论文卡和单页详情。DSH 的 React 只包裹 iframe，工作台也要能通过 MCP 资源和离线 srcDoc 单独加载。没有组件目录和 React 打包步骤。先复用上述控件，新增复杂能力再按[项目 Skill](.agents/skills/workbench-design/SKILL.md)选库。

## 采用的官方建议

主规范选 **Microsoft Fluent 2 · Layout**。它覆盖桌面工具的紧凑表单、对齐和窗口缩放，4 px 刻度也能保留本项目已有的 4/8/12 px 间距。按可用宽度适配，不套用另一平台的尺寸。下表每行给出实际读取的正文与应用范围。具体取值见下一节。

| 文档和章节（链接即实际 URL） | 官方建议摘要 | 项目应用 |
| --- | --- | --- |
| [Microsoft Fluent 2 Layout · Spacing and proximity / Global spacing ramp](https://fluent2.microsoft.design/layout) | 按 4 px 基准组织间距，相近元素形成语义组 | `--space-1` 到 `--space-6`，筛选、卡片和外边距 |
| [Microsoft Fluent 2 Layout · Applying Fluent spacing / Responsive spacing](https://fluent2.microsoft.design/layout) | 随空间调节组内外距离，列表文字左对齐、图标居中 | `.mode-chip`、`.tab-btn`、`--gutter`、`--panel-pad` |
| [Microsoft Fluent 2 Layout · Grid / Grid anatomy](https://fluent2.microsoft.design/layout) | 用列、栏间距和外侧留白组织内容 | `.app-shell` 定外沿，`.search-layout`、`.search-filters` 共享列间距 |
| [Microsoft Fluent 2 Layout · Alignment / Vertical alignment、Horizontal alignment](https://fluent2.microsoft.design/layout) | 让边沿与中心落在可预测的共同轴上 | 输入、排序、年份及主按钮底边对齐，标题和内容以同一左沿起排 |
| [Microsoft Fluent 2 Layout · Responsive techniques / Reflow](https://fluent2.microsoft.design/layout) | 随窗口宽度重新排列内容，保留访问路径 | 六个页签折行，检索方式由侧列转到表单上方，保留原节点和焦点 |

### 材质例外

[Apple HIG Materials · Liquid Glass](https://developer.apple.com/design/human-interface-guidelines/materials.md) 建议将玻璃留给导航和控制层，内容区保持清晰，限制自定义材质的范围。本项目只借用这条材质建议。布局和间距仍使用 Fluent 2。用户偏好拟液态玻璃，Web 试排仅在 `.tabs`、`.tab-btn.active` 和选中的检索方式使用半透明高光。使用 `--glass-fill`、`--glass-edge`、`--glass-active`、`--glass-shadow` 及 `--glass-radius` 20 px，活动内沿半径扣除 4 px。支持时叠加 18 px 背景模糊与边缘明暗变化，关闭透明效果或无支持时保留实色和焦点。CSS 为视觉近似，未使用系统材质或实时折射。题录、长文本和表单不加模糊。保留品牌标志，工作台导航用 Lucide 静态 SVG，移除重复图案、彩色徽章和序号。

## 运行规则与变量

单位均为 CSS px。**项目约定**指已有宿主契约或沿用值，**试排**指本轮在实际视口上选择的项目值。表中数字不代表官方默认值。媒体条件只能写字面量，用布局检查覆盖边界。

| 用途 | 变量或选择器与数值 | 范围、例外与来源 |
| --- | --- | --- |
| 明暗主题 | `--bg-primary`、`--bg-secondary`、`--text-primary`、`--text-secondary`、`--border-secondary`、`--accent` | 项目约定。浅色回退依次为 #fff、#f6f8fa、#1f2328、#57606a、#e5e9f0、#0969da。保留宿主 `--color-*` 与暗色规则。主按钮前景 `--on-accent` 随明暗切换 |
| 字体与文字层级 | `--font-sans`、`--font-mono`，`--type-caption` 12、`--type-body` 13、`--type-input` 14、`--type-heading` 16、`--type-title` 18 | 宿主字体和 13 正文、1.5 行高为项目约定。试排依次用于标签和状态、导航与正文、查询输入、检索标题、产品名。正文 400，控件 600，标题 700。图谱坐标、紧凑题录注记另按可读空间排版 |
| 间距 | `--space-1` 4、`--space-2` 8、`--space-3` 12、`--space-4` 16、`--space-5` 20、`--space-6` 24 | 试排。标签到输入用 4，同组按钮 8，字段间 12，表单分组 16，面板内外 20 或 24。1 px 分隔线和焦点线不参与间距刻度 |
| 栅格与留白 | `--content-max` 1160，`--gutter`、`--panel-pad` 均为 24，窄窗均为 12。宽屏检索方式列 `--mode-width` 208 | 试排。工作台居中，页签六等列。检索表单占剩余宽度，排序比年份宽，数量等宽于年份，主操作随内容。长标题可断行，输入内容允许内部滚动 |
| 窗口断点 | `@media (max-width: 959px)`，`@media (max-width: 719px)` | 试排。960 起左右布局，720–959 检索方式在上、五等列。959 及以下隐藏冗余导航图标，优先容纳三位计数。719 及以下页签三列两行、模式两列、筛选两列、主按钮满行。按 iframe 内宽判定。图谱、时间轴保留内部平移和滚动 |
| 圆角 | `--radius-sm` 6、`--radius-md` 8、`--radius-lg` 10 | 项目约定。控件、卡片、工作区外框依次使用。状态标记保留胶囊形状 |
| 控件 | `--control-sm` 32、`--control` 36、`--control-lg` 44 | 试排最小高度。辅助按钮、表单和主操作、检索词与主导航。密集桌面控件允许小于触屏建议，粗指针扩大主要交互区。键盘焦点可见，按钮状态不能只靠颜色 |
| 状态与详情 | `#statusStrip`、`#configPanel`、`#mainViewContainer`、`#detailViewContainer` | 项目约定。配置计数不代表网络可达；配置隐藏时遮蔽密钥。详情复用当前窗口，关闭后返回原焦点与滚动位置。跨页签切换回到顶部。保留宿主返回、Enter、Escape 和中文输入法行为 |

## 评估过的其他体系

下列均已读取正文，仅作为选择依据，不导入其尺寸、断点或变量。

- 平台适配见 [Apple HIG Layout · Adaptability、Guides and safe areas](https://developer.apple.com/design/human-interface-guidelines/layout.md)。当前嵌入区由宿主提供可用矩形，无原生刘海或方向锁定，独立全屏原生化时再核对安全区。
- [Material Design 3 Canonical layout examples · Examples / List-detail](https://m3.material.io/foundations/layout/canonical-examples/overview) 经浏览器渲染读取。宽窗可同时排列表和详情。本项目详情含图文与长操作栏，继续沿用单页详情。Compose 指南限 Android，本项目未采用，未核实其实现参数。
- [IBM Carbon Spacing · Spacing scale、Applying spacing](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview)（[原入口](https://carbondesignsystem.com/building-blocks/foundations/spacing/overview) 重定向）和 [Atlassian Spacing · 8 pixel base unit、Space tokens](https://atlassian.design/foundations/spacing/) 用于检查密度与命名。已有 Fluent 映射，不另设同值别名。
- [Ant Design Layout · Adaptation、Grid Unit、Raster](https://ant.design/docs/spec/layout/) 的后台栅格适合更复杂页面，本表单保持按内容分列。

复测命令和验收阈值见[布局检查](tests/zcode-paper-search/check_layout.py)与[项目 Skill](.agents/skills/workbench-design/SKILL.md)。记录变更时区分已渲染视口、模拟宿主、真实宿主和未测系统。
