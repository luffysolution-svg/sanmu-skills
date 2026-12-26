# 响应式布局

改变视口、导航、表单或详情排列时读 [Fluent 2 Layout · Responsive techniques / Reflow](https://fluent2.microsoft.design/layout)。评估列表和详情并排时再读 [Material 3 Canonical layout examples · Examples / List-detail](https://m3.material.io/foundations/layout/canonical-examples/overview)，仅返回占位页时使用渲染后的正文。评估后台固定栅格时读 [Ant Design Layout · Adaptation / Raster](https://ant.design/docs/spec/layout/)。本项目沿用根 DESIGN.md 的断点。

运行 [Chromium 检查](../../../../tests/zcode-paper-search/check_layout.py)。普通桌面和窄侧栏的截图分别为 1440×900、390×900。布局脚本覆盖 320 至 1440 的 13 档宽度。1023 及以下保留带文字的紧凑导航，1024 起检查左侧导航以及详情页的阅读队列。全页与导航横向溢出为 0，导航、模式和检索按钮无截断或意外换行，筛选控件高度至少 36 px，主操作在窄窗保持 44 px，导航图标保留可访问名称，弹层边界落在视口内，长查询自动换行。详情打开与返回、五种模式、六个页面、设置面板均应可操作。图谱平移与时间轴滚动限于自身容器。首屏不铺开来源、模式、筛选或版本信息。提交无效的折叠字段须自动展开和聚焦，通知不能遮住字段。操作完成或取消后恢复焦点。

用[阅读器检查](../../../../tests/zcode-paper-search/check_reader.py)在 320、390、685、768、1440 宽度验证长标题、多作者、检索路径、单项设置、阅读区切换、力导向图与时间轴。切走后晚到的引文响应不能夺回焦点，停止等待要立即恢复操作。

涉及新页面或极端数据时给合成 fixture 增加相应场景。复测时检查深色和实色回退，逐张看文字是否可读、图标是否挡字，不能只看断言是否通过。
