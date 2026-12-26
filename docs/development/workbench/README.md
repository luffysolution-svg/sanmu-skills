# 工作台渲染验收

2026-12-26，在 Windows 上用 Python Playwright 1.60.0、无头 Chromium 和合成 RPC 数据执行[布局检查](../../../tests/zcode-paper-search/check_layout.py)。直接加载根目录工作台的 srcDoc，屏蔽网络。使用同一份合成题录、关键词、浏览器、字体和视口对比，截图为原始 PNG，无真实用户数据。题录只用于排版。

| 场景 | 改动前（51efa09） | 复测 |
| --- | --- | --- |
| 1440×900 | [检索](before-1440.png) | [检索](search-1440.png) · [结果与键盘焦点](results-1440.png) |
| 390×900 | [侧栏](before-390.png) | [侧栏](search-390.png) |
| 1440×900 暗色 | 未单独留图 | [普通透明度](search-dark-1440.png) · [减少透明度](reduced-1440.png) |

## 发现与修复

- 1440 宽时原筛选控件高 29–30，左右只留 12。复测控件均为 36，五列底沿同为 390.75，内容宽 1160，左右各 140。搜索框高 44。新字体栈能由宿主覆盖，缺省不再因自引用落到 Times New Roman。
- 390 宽时原导航横向还有 240 未显示，320 宽时有 310。改为窄栏三列两行后，两种宽度的左右边距均为 12，检索主操作独占一行，导航无需横滚。长关键词允许在输入框内滚动。
- 首次试排仍在 720 宽处发生四处换行。复审后在中宽窗隐藏重复图标。320、390、719、720、768、959、960、1440 八种宽度均测得全页和导航水平溢出为 0，导航、模式与主按钮均无截断或意外换行。720 和 768 另以三位数计数复测。
- 390×660 通过键盘打开第三篇、加入收藏、在详情进入另一篇关联文献、按 Escape 返回。检查换篇时回到页首，重绘后仍聚焦原题录并恢复滚动位置，切换结果后筛选区可见。短摘要不再因窄窗三行限制被截掉。
- 五种检索模式、六个页签、设置打开与关闭在 320、390、720、960、1440 宽处检查横向溢出。测试同时覆盖宿主主题消息、透明效果开关。图谱平移、超长文件名、不同操作系统的字体替换仍需按具体数据验收。

## 复现

从仓库根运行。下列命令将 Git 原始字节写入独立基线文件，保留 CRLF。浏览器依赖见[项目 Skill](../../../.agents/skills/workbench-design/SKILL.md)。

```sh
python -c "import pathlib, subprocess; d=pathlib.Path('dist'); d.mkdir(exist_ok=True); (d/'baseline.html').write_bytes(subprocess.check_output(['git','show','51efa09:assets/panel.html']))"
python tests/zcode-paper-search/check_layout.py --panel dist/baseline.html --measure-only --out dist/before
python tests/zcode-paper-search/check_layout.py --out dist/after
```

脚本生成各宽度的 `metrics.json` 和图片。界面检查与[宿主兼容验证](../DSH.md)分开，未验证真实账号、Electron 交互界面或线上服务。
