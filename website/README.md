# 产品文档维护

[中文站](https://luffysolution-svg.github.io/sanmu-skills/) · [English](https://luffysolution-svg.github.io/sanmu-skills/en/)

在仓库根运行。建议使用独立 Python 环境。构建仅依赖 Jinja2 和 markdown-it-py，浏览器验收另装 Playwright 与 Chromium。

```sh
python -m pip install -r website/requirements.txt
python website/build.py
python website/verify.py
python -m pip install playwright
python -m playwright install chromium
python website/check.py
python -m http.server 8080 --bind 127.0.0.1 --directory dist/pages
```

本地地址为 [http://127.0.0.1:8080/sanmu-skills/](http://127.0.0.1:8080/sanmu-skills/)。浏览器测试在独立端口启动临时服务并退出，截图留在 dist/pages-check。给 check.py 传入线上首页 URL 可复验已发布版本。

- 文章放在 content 下，按语言成对维护。首行是标题，第二段直接回答问题。二级标题使用相同的英文锚点，以便切换语言。版本占位符 `{{version}}` 从分发清单读取。
- 首页与文档共用 page.html、icons.html 和 static 目录。山景由 landscape.js 用 Canvas 绘制，预生成 landscape.webp 和 share.png。更新插画时在装有 Playwright 的 Windows 环境从仓库根运行 `python website/artwork.py`。线上无需重绘。
- [Pages 工作流](../.github/workflows/pages.yml)仅上传 dist/pages/sanmu-skills。发布顺序为生成正文与搜索索引、检查本地链接和语言对、上传、部署。不要上传仓库根、整个 dist、内部文档或个人工作区。
- 更新 SEO 元信息时保持每页独立 canonical、双向 hreflang、可见正文和结构化数据一致。站点地图与 llms.txt 从公开页面列表生成。项目子路径不能设置域名级 robots.txt。
