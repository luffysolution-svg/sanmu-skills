# 间距与对齐

修改组件密度、栅格、控件或文字时读 [Fluent 2 Layout · Global spacing ramp / Applying Fluent spacing / Grid anatomy / Alignment](https://fluent2.microsoft.design/layout)，再定位根 DESIGN.md 的间距与控件表。小间距绑定同组内容，较大间距分隔任务，优先引用现有语义变量。

按紧密、中等和区块三个层级选择间距，核对跨体系输入时查 [Carbon Spacing · Spacing scale](https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview) 和 [Atlassian Spacing · Space tokens / Spacing usage](https://atlassian.design/foundations/spacing/)。不要直接复制 token 后缀。核对来源的 px 列，再映射到项目已有变量。

验收时测量可见控件的边界框。宽屏四个筛选输入底边差小于 1 CSS px，检索箭头和输入框最小高度均为 44 CSS px，面板左右留白差小于 1 CSS px，字段标签与控件左沿一致。检查中英文换行、焦点轮廓和长标题，避免固定高度截字。

样式表和模板内联样式都执行 `python tests/zcode-paper-search/check_design.py`。新增尺寸先定义语义变量，禁止用豁免列表跳过旧模板。图谱坐标和断点按根规范单独核验。
