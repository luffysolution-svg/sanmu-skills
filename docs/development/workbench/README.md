# 三木工作台验收记录

## 1.13.0 候选版展示

2026-12-27，Windows Chromium。用实际 `assets/panel.html` 加载离线 iframe，复用 `check_layout.py` 和 `check_reader.py` 的合成题录、图谱及模拟工具响应。对外使用[操作动图](../../showcases/workbench/tour.gif)与[七张截图清单](../../../screenshots.json)，本页下方保留旧版验收基线。

- 685 × 820 侧栏从输入主题、展开筛选、提交、点击题名、展开参考文献，到返回检索路径和切换引文网络、时间轴。录制加了橙色指针提示，GIF 加速播放，不代表真实检索延迟或帧率。1440 × 900 另拍深色双栏阅读。
- 320–1440 共 13 个视口通过布局和几何回归。另测阅读、快捷键、主题和减少动态效果。未上传用户文献、查询付费来源或写入 Zotero。

## v1.11 阅读工作台

Chromium 在离线沙箱中运行实际工作台，合成数据包含三篇论文、十位作者和两处 PDF 来源。桌面与侧栏使用同一份 HTML。[设计依据](../../../DESIGN.md)及[复测命令](../../../.agents/skills/workbench-design/SKILL.md)。

| 可用宽度 | 核对项目 |
| --- | --- |
| 1440 | [桌面阅读队列与长标题](reader/read-1440.png) |
| 685 | [检索结果](reader/results-685.png) · [检索路径](reader/path-685.png) · [等待和停止](reader/waiting-685.png) · [时间轴](reader/graph-timeline-685.png) |
| 390 | [暗色阅读](reader/read-dark-390.png) · [设置](reader/settings-390.png) |

## 历史基线与实机记录

下方记录对应前期版本，保留用于复现对比。2026-12-26，Windows，基线 `a9b579d`，新面板 `0843b3f`。本机已从 DeepSeek Harness 0.3.0-rc.5 右侧栏打开「三木文献检索」，工作区已有批次加载成功。下图只保留控件与宿主页签，未显示研究内容和凭证。具体安装与回滚见 [DSH](../DSH.md)。

![本机桌面侧栏上半部](dsh-685.png)

## 同一数据下的视觉检查

除上方实机图外，均为本地 Playwright 1.60.0、Chromium、合成内容。加载正式的单文件 srcDoc，使用 DSH 相同的 sandbox 标志，拦截外部请求。两轮均使用相同查询、三篇合成题录与浅色同白宿主变量。基线筛选常驻，新版默认收起。手机和平板使用浏览器视口，未在实体手机上运行 DSH。

| 视口 | 改前 | 改后 | 复测 |
| --- | --- | --- | --- |
| 390 × 900 | [原界面](before-390.png) | [检索](search-390.png) · [空白](empty-390.png) · [筛选](filters-390.png) | [结果](results-390.png) · [清空确认](confirm-390.png) |
| 768 × 900 | [原界面](before-768.png) | [检索](search-768.png) | 导航与四列筛选在同宽窗口对齐 |
| 1440 × 900 | [原界面](before-1440.png) | [检索](search-1440.png) · [空白](empty-1440.png) | [结果](results-1440.png) · [暗色](search-dark-1440.png) · [减少透明](reduced-1440.png) |

## 预期与实测

| 动作与预期 | 实测结果 | 证据 |
| --- | --- | --- |
| 输入长检索词，窄窗不遮字 | 通过。390 视口输入由 44 增至 64，分两行，提交按钮 44 高，左右各 20。1440 视口为 44 高，左右各 340 | [逐宽度度量](metrics.json) |
| 打开方式与筛选，切换各页 | 通过。320、390、719、720、768、959、960、1440 的页面与导航水平溢出均为 0。720 起四个筛选控件底沿差为 0，高 36。修复了全文页在 720 宽时溢出 25 的问题 | [布局测试](../../../tests/zcode-paper-search/check_layout.py) |
| 模式选择、设置、无效筛选按键返回 | 通过。学者切回主题聚焦输入框，Exa 配置返回来源按钮。折叠每源条数后提交 22，展开并聚焦条数，通知不遮值 | [键盘检查](../../../tests/zcode-paper-search/check_layout.py) |
| 收藏、关联详情、批注与误删保护 | 通过。Enter 进入第三篇，收藏重绘、切换关联文献再 Esc 返回，焦点和滚动复原。清空默认聚焦取消，Esc 不提交。快速点击收藏、批注回车再失焦只发一次，报错可重试 | [面板单测](../../../tests/zcode-paper-search/test_panel.mjs) |
| 未知耗时、解析进度、轮询暂时失败 | 通过。忙时延后，失败时局部说明并 5 秒重试，忽略过期快照。已有页数显示实测进度。运行中的任务受后端保护 | [面板测试](../../../tests/zcode-paper-search/test_panel.mjs) · [工具测试](../../../tests/zcode-paper-search/test_mcp_server.mjs) |
| 宿主同白、主题切换、降低动态 | 通过。实机同白使控件消失，回退后页面为白色、输入为浅灰。只推主题时释放上一主题的颜色，过渡结束后正文及题录和页面对比度至少 4.5。减少动效时不激活透镜，不移动正文 | [设计依据](../../../DESIGN.md) · [布局测试](../../../tests/zcode-paper-search/check_layout.py) |

在 390 × 720 触摸模拟中，从检索点到历史。Chromium 合成帧按时间顺序抽取，采集时间相对第一帧为 [37ms](tap-03.png)、[372ms](tap-05.png)、[406ms](tap-08.png)、[473ms](tap-12.png)、[603ms](tap-20.png)。独立检查触摸开合筛选、切换学者再返回主题，焦点正确，未捕获页面错误。WebGL2 路径在此轮启用。截图采集间隔不等，不能用于证明固定帧率。实机只验证当前系统渲染状态，不推断显卡加速能力。

## 复现和限制

```sh
python -c "import pathlib,subprocess; d=pathlib.Path('dist'); d.mkdir(exist_ok=True); (d/'baseline.html').write_bytes(subprocess.check_output(['git','show','a9b579d:assets/panel.html']))"
python tests/zcode-paper-search/check_layout.py --panel dist/baseline.html --measure-only --out dist/before
python tests/zcode-paper-search/check_layout.py --out dist/after
```

[项目 Skill](../../../.agents/skills/workbench-design/SKILL.md) 包含依赖与复测步骤。没有实际提交付费检索、云端 OCR、Zotero 写入或删除。额外空白 profile 启动停留在插件加载阶段，已关闭该临时实例。日常使用的原 profile 正常挂载。此次为本机定制构建，不会更新市场或自动发布。
