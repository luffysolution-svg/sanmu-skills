# 平台和组件复用

侧栏挂载、主题、焦点、窗口方向和材质变化时读本页。查 [Apple HIG Layout · Adaptability / Guides and safe areas](https://developer.apple.com/design/human-interface-guidelines/layout.md) 和 [Materials · Liquid Glass](https://developer.apple.com/design/human-interface-guidelines/materials.md)，再对照根 DESIGN.md 的平台例外。桌面 Web 以宿主提供的 iframe 为可用区域。检查主题切换、宿主字体覆盖、未传字体时的回退、减少透明度及强制色。主操作可见、Tab 焦点清楚、Enter 和 Escape 可用，无悬停专属入口。

先找现有实现。若未来宿主已具备 React 运行时并确需新能力，按下表优先评估。测试包体、键盘、宿主 CSP、ARM/离线分发和可访问名称。保留上游许可，映射项目颜色、圆角、字号与动效。

| 能力 | 首选 |
| --- | --- |
| 通知、命令搜索、验证码 | sonner、cmdk、input-otp |
| 滚动数字、轮播 | @number-flow/react、embla-carousel-react |
| 拖拽排序、看板 | @dnd-kit/core 与 @dnd-kit/sortable |
| 日期选择、文件拖放 | react-day-picker、react-dropzone |
| 高级表格、浮层定位 | @tanstack/react-table、@floating-ui/react |

当前 iframe 与宿主 React 隔离。简单字段优先原生表单，勿引入 CDN、运行时编译或新端口。现有图标取自 lucide-static 1.96.0 的 SVG 子集，复用内联 symbol，保留页面内许可。

涉及可见动作数量、操作层和搜索框时，按 [HIG Layout · Visual hierarchy](https://developer.apple.com/design/human-interface-guidelines/layout.md)、[Toolbars · Best practices](https://developer.apple.com/design/human-interface-guidelines/toolbars.md) 和 [Search fields · Best practices](https://developer.apple.com/design/human-interface-guidelines/search-fields.md) 取舍。涉及删除、进度和反馈时按根 DESIGN.md 的 Dialog 与 Toast 条目核对。原生 popover、details、dialog、progress 保留键盘语义。发布检查需包含 Geist 的 OFL 和图标许可。

DSH 浅色可能把三层背景都传成白色。使用同白夹具检查检索输入区与页面有明度差，再只发主题更新检查暗色和恢复浅色。无加速、减少动态或强制色时验证导航的实色选中状态。真实宿主截图仅截插件区域，避开路径、密钥与实际研究内容。
