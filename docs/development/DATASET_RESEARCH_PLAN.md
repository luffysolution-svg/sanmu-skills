# 三木科研数据集检索与获取功能开发计划 (Dataset Research & Retrieval Plan)

> **状态：待评审的历史方案**。原稿 v1.0.0，2026-10-29。2026-12-26 随仓库同步归档。本文保留需求、接口草案、估算和验收设想，未进入 v1.11.1 的工具清单。
>
> 目标是让研究者从论文追溯原始数据。优先验证 DOI 关联是否准确，并分别呈现元数据、文件可取性与许可。建议先从单篇论文的只读关联检索验证价值，下载、收藏和写入 Zotero 另行评审。
>
> 实施前按来源重新核对 API、权限、限额和许可。示例记录仅作说明。界面部分按 v1.11 的阅读流程整理，原稿布局已归档。开发时先读 [DESIGN.md](../../DESIGN.md)、[工作台设计 Skill](../../.agents/skills/workbench-design/SKILL.md) 和[现行宿主契约](PROJECT_MEMORY.md)。

## 一、项目背景与需求定义

### 1.1 需求背景
`sanmu-skills` 当前在文献题录检索（OpenAlex, Semantic Scholar, Crossref）、全文/SI 获取（Europe PMC, SciVerse）、文档 OCR（`sanmu-doc2md`）和精读（`sanmu-paper-reader`）上已具备完整闭环。然而，在针对**材料/化学/催化（如 Ni/g-C₃N₄ 光催化析氢）与材料 AI** 等课题的研究中，科研人员高度依赖实验原始数据（XRD/XPS/TEM 等原始谱图、产氢测试数据）与计算原始结构/轨迹（DFT 计算 VASP POSCAR/OUTCAR、吸附能自由能数值）。

原稿按以下顺序评估候选数据源。

### 1.2 核心接入源与优先级分期

| 平台 | 角色与定位 | 接入期数 | 官方 API / 权限约束 | 实际交付能力边界 |
|---|---|---|---|---|
| **DataCite REST / Commons** | 跨仓储 DOI 数据集发现入口 | **P1 (第一期)** | REST API 公开只读，免 Key 匿名访问。 | 产出结构化元数据、DOI Landing URL、作者与关联论文关系；**不直接等于数据文件直链**。 |
| **Zenodo** | 综合科研数据、计算包与附件 | **P1 (第一期)** | REST API 公开检索免 Key，公开文件可直接下载。 | 提供完整文件列表、字节大小、MD5/SHA256 Checksum 与公开文件直链下载。 |
| **Figshare** | 论文数据、谱图、补充附件 | **P1 (第一期)** | REST API 公开检索与文件下载免 Key。 | 支持按文章/数据集获取多文件清单，并支持公开数据文件下载。 |
| **OpenAIRE Graph** | 论文与数据集双向关联图谱 | **P2 (第二期)** | Graph API v3/v4，匿名 60 次/小时，配 Key 提升配额。 | 补全「论文 DOI ↔ 衍生数据集」的复杂关联网络，解决论文正文未显式标注数据 DOI 的情况。 |
| **NOMAD** | 材料计算/实验数据专库 | **P2 (第二期)** | REST API 公开读，免 Key，提供 raw / archive 下载。 | 材料计算文件（VASP 输入输出）、CIF 晶体结构与结构化属性，极度契合催化复现。 |
| **Catalysis-Hub** | 表面催化反应与吸附计算库 | **P2 (第二期)** | GraphQL API 公开免 Key。 | 表面吸附能、反应自由能与催化活性位点结构，直接对接单原子与表面反应计算。 |
| **Materials Project** | 晶体相与电子结构基准 | **P2 (第二期)** | `mp-api` / REST，需个人 API Key。 | 稳定相相图、能带、态密度参考。作为基底（g-C₃N₄ 及其同素异形体）的基础性质数据源。 |
| **Google Dataset Search** | 全网网页级数据检索 | **P3 (辅助)** | **无官方公开搜索 API**。 | 提供「在 Google Dataset Search 中检索」的网页外链按钮，不封装伪 API。 |
| **re3data** | 科研数据仓储目录导航 | **P3 (辅助)** | REST API v4.0。 | 检索「有哪些专业领域的材料/化学数据库」，用于仓储推荐而非单个数据集条目。 |

### 1.3 核心状态解耦准则
系统在设计与呈现上，必须严格区分并解耦以下三个状态，绝不可混淆：
1. **元数据可见 (`metadata_accessible`)**：已成功从 DataCite 或仓储获取到数据集标题、作者、年份、DOI、介绍页链接。
2. **文件可获取 (`files_available / downloadable`)**：已取得明确的文件清单、文件格式、下载直链或解析端点（Zenodo/Figshare/NOMAD 明确提供；DataCite 仅当特定仓库提供 `contentUrl` 时可用）。
3. **许可开放 (`license_open`)**：CC0 / CC-BY 等开放许可为 Open；CC-BY-NC / 专有 / 申请受限 / 禁运期（Embargo）标为 Restricted/Closed。

---

## 二、总体架构与单源原则

严格遵循 [`AGENTS.md`](../../AGENTS.md) 与 [`docs/development/PROJECT_MEMORY.md`](PROJECT_MEMORY.md) 的单源架构与红线：

```
sanmu-skills 架构调用拓扑 (保持单一源头)
┌──────────────────────────────────────────────────────────────┐
│                    assets/panel.html                         │
│     (纯 HTML/JS，无外壳依赖，全宿主 1:1 共享同一个工作台 UI)     │
└───────────────────────────────┬──────────────────────────────┘
                                │ JSON-RPC / tools/call
                                ▼
┌──────────────────────────────────────────────────────────────┐
│                 scripts/mcp-server.mjs                       │
│    (统一 24+ 项 MCP 服务端，负责校验、状态事务管理与命令分发)    │
└───────────────────────────────┬──────────────────────────────┘
                                │ runPython (stdio JSON)
                                ▼
┌──────────────────────────────────────────────────────────────┐
│        skills/sanmu-paper-search/scripts/paper_search.py     │
│        (可移植 CLI，子命令: search, lookup, datasets, ...)    │
└───────────────┬───────────────────────────────┬──────────────┘
                │                               │
                ▼                               ▼
  skills/.../scripts/_datasets.py   skills/.../scripts/fetch_dataset.py
  (DataCite/Zenodo/Figshare 聚合)     (防 SSRF、流式安全下载与哈希校验)
```

1. **单源维护**：
   - 数据集检索与获取的业务核心仅在 `skills/sanmu-paper-search/scripts/` 中用 Python 3.10+ 标准库实现。
   - 前端交互与展现仅在 `assets/panel.html` 单文件中迭代，修改后执行 `python distribution/build.py sync-shell` 并检验分发镜像。
   - DeepSeek Harness 原生适配层（`scripts/dsh-client.js`）与 ZCode 适配层零分叉。
2. **不引入新常驻进程**：不增设独立的 HTTP 监听端口或 SQLite/MySQL 服务，批次管理严格遵循插件现有数据目录规范。

---

## 三、后端详细技术方案

### 3.1 核心数据结构设计

在 `skills/sanmu-paper-search/scripts/_datasets.py` 中定义标准对象规范：

#### A. 数据集条目模型 (`DatasetRecord`)
```json
{
  "resource_kind": "dataset",
  "dataset_key": "doi:10.5281/zenodo.1234567",
  "title": "Dataset for Ni single-atom catalysts on g-C3N4 for photocatalytic H2 evolution",
  "creators": [
    { "name": "Sanmu, W.", "affiliation": "Guangzhou University", "orcid": "0000-0002-xxxx-xxxx" }
  ],
  "publisher": "Zenodo",
  "repository": "zenodo",
  "year": 2024,
  "publication_date": "2024-05-12",
  "identifiers": {
    "doi": ["10.5281/zenodo.1234567"],
    "concept_doi": ["10.5281/zenodo.1234566"],
    "zenodo_id": ["1234567"]
  },
  "landing_url": "https://zenodo.org/records/1234567",
  "description": "Raw XRD, XPS and photocatalytic H2 evolution rate data for Ni/g-C3N4...",
  "license": "CC-BY-4.0",
  "license_status": "open",
  "access_status": "downloadable",
  "files_summary": {
    "total_files": 4,
    "total_size_bytes": 15842100,
    "formats": ["csv", "xlsx", "cif", "zip"]
  },
  "files": [
    {
      "file_id": "d0f9bd7b-02a6-4dc4-9c66-d713fad38eba",
      "filename": "photocatalytic_h2_rates.csv",
      "size_bytes": 1048576,
      "media_type": "text/csv",
      "checksum": { "algorithm": "md5", "value": "11e35f405a12f6928378d6995e08a4e4" },
      "download_url": "https://zenodo.org/api/records/1234567/files/photocatalytic_h2_rates.csv/content",
      "access_status": "public"
    }
  ],
  "related_papers": [
    {
      "relation_type": "isSupplementTo",
      "target_identifier": "10.1002/adma.202313513",
      "target_identifier_type": "doi",
      "evidence_level": "explicit_metadata"
    }
  ],
  "provenance": [
    { "provider": "zenodo", "record_id": "1234567", "retrieved_at": "2026-10-29T14:30:00Z" }
  ]
}
```

#### B. 数据集去重与版本关系算法
- **精准版本合并**：当且仅当多个来源返回**相同的精确版本 DOI**（或规范化后的同一仓库记录 ID）时合并，合并时保留各来源的 `provenance`。
- **概念 DOI (Concept DOI) 与版本 DOI**：如 Zenodo 的代表全版本的 Concept DOI，作为版本族指针记录在 `identifiers.concept_doi`，**绝不将不同版本的条目盲目合并**。
- **与论文去重完全隔离**：文献去重走 `_core.py:deduplicate`；数据集去重走 `_datasets.py:deduplicate_datasets`，防止因论文 DOI 相同而将附属的数据集与论文记录混淆。

### 3.2 Provider 适配器模块设计

全部适配器置于 `skills/sanmu-paper-search/scripts/`，继承或复用 `_providers.py:Client` 的请求机制：

1. **`_datacite.py` (DataCite REST 适配器)**:
   - 端点：`https://api.datacite.org/dois`
   - 查询过滤：`resource-type-id=dataset`，支持 Lucene 语法布尔检索、年份区间、许可过滤。
   - 关系提取：解析 `attributes.relatedIdentifiers`（识别 `IsSupplementTo`, `IsReferencedBy`, `IsDerivedFrom` 等关联论文 DOI）。
   - 文件与 Landing 分流：将 `attributes.url` 明确标识为 `landing_url`；若返回 `attributes.contentUrl` 则记为潜在文件候选，其余标记为「需至仓储页面下载」。
2. **`_zenodo.py` (Zenodo REST 适配器)**:
   - 端点：`https://zenodo.org/api/records`
   - 过滤：`type=dataset`（支持 `q` 查询、排序、分页）。
   - 文件直链提取：直接提取 `files[]` 中的 `key`, `size`, `checksum`, `links.self`。
   - 关联关系：解析 `metadata.related_identifiers`。
3. **`_figshare.py` (Figshare v2 适配器)**:
   - 端点：`https://api.figshare.com/v2/articles/search` (POST 检索) 或 `https://api.figshare.com/v2/articles/{id}`
   - 过滤：限定 `item_type=3` (Dataset)。
   - 文件提取：提取文章详情中的 `files[]`（包含 `id`, `name`, `size`, `download_url`）。
4. **`fetch_dataset.py` (安全流式下载引擎)**:
   - **防 SSRF 严格拦截**：所有下载链接在 DNS 解析时验证实际 IP，严防回环地址（`127.0.0.1`）、内网地址（`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`）及链路本地地址（`169.254.0.0/16`）。每跳 HTTP 重定向均重新做协议（强制 HTTPS/HTTP）与 IP 安全校验。
   - **配额与限制**：单文件上限默认 2 GB（可配置），单批次总字节限制，超时安全中断。
   - **临时文件原子化**：写入 `.part` 临时文件，下载完毕后比对 Checksum（MD5 或 SHA-256），校验一致后重命名落盘；同名文件采用自动数字递增后缀，绝不覆盖已有实验数据。
   - **ZIP 防炸弹策略**：针对数据集 ZIP 包，第一期仅以单文件形式保存为 `.zip`，**不执行自动递归解压**，确保磁盘安全。

### 3.3 存储与批次管理规范 (`write_bundle`)
数据集运行批次存放于 `PLUGIN_DATA/runs/dataset-search-{timestamp}-{hash}/`：
- `run.json`：标明 `"resource_kind": "dataset"`, 检索命令、各源状态（`success`, `partial`, `failed`）、耗时。
- `datasets.json`：标准化数据集记录列表。
- `papers.json`：写入空列表 `[]`，以兼容旧版无缝只读解析器。
- `report.md` / `summary.md`：生成 Markdown 格式的执行审计报告。
- `manifest.json`：严格为所有产出文件生成 SHA-256 摘要，遵循现有 `_core.py:check_bundle` 校验规范。

### 3.4 MCP Server 扩展 (在 `scripts/mcp-server.mjs`)
在现有 24 个统一工具基础上，采用最少必要接口原则扩展，保持 `inputSchema.additionalProperties = false`：
1. `search_datasets`：
   - 参数：`query` (string), `sources` (array: `datacite`, `zenodo`, `figshare`), `limit` (1..20), `yearFrom`, `yearTo`, `openOnly` (boolean)。
2. `lookup_dataset`：
   - 参数：`id` (DOI 或仓储专属 ID), `preserveActiveRun` (boolean)。
3. `find_related_datasets`：
   - 参数：`paperDoi` (string，论文 DOI), `preserveActiveRun` (boolean)。
   - 行为：以论文 DOI 检索 DataCite、Zenodo 的相关引用关系，返回该论文附属或引用的数据集列表。
4. `download_dataset_files`：
   - 参数：`datasetKey` (string), `fileIds` (array of string), `saveDir` (string, 可选)。
   - 行为：调用 `fetch_dataset.py` 按需下载用户勾选的文件，下载成功后将本地保存绝对路径与 SHA-256 记录写回。

---

## 四、工作台交互草案

### 4.1 从论文追溯数据

在论文详情「全文与解析」中按需提供「查找关联数据集」。点击后以 DOI 调用拟议的 `find_related_datasets`，保留当前主检索批次（`preserveActiveRun: true`）。按来源区分有明确关系、未找到和查询失败。候选项标出关系类型与证据，不能将仅有标题相似的结果标为论文原始数据。

打开数据集后，用返回按钮或 Escape 回到原论文，保留区段、滚动位置、焦点和批注草稿。切换论文后，上一条查询的迟到响应不得覆盖当前内容。

### 4.2 直接检索与结果

独立检索若立项，复用检索方式选择器，无需增加顶层导航。表单接受关键词或 DOI，来源可选 DataCite、Zenodo、Figshare。年份、条数、仅含可下载文件、仅开放许可按需展开。与论文检索分别保留输入和筛选状态。

结果行优先展示标题、仓储、版本、日期与作者。许可、已核实的文件数量、关联论文 DOI 和关系类型使用清晰文字。主操作为查看文件清单，无清单时可访问原始仓储。收藏与写入分开。布局、颜色、尺寸与键盘交互遵循[现行工作台规范](../../DESIGN.md)。

### 4.3 文件清单与下载

- 显示文件名、格式、大小和仓储提供的校验信息。仓储没有返回文件列表时，保留未知状态。
- 下载需明确选定文件和保存位置。单文件与批量下载共用校验流程，区分下载中、已保存、校验失败，成功后可以打开目录。
- 原稿建议仅对小于 1 MB 的纯文本或 CSV 预览前 50 行。大型 ZIP、HDF5 和原始谱图仅展示元信息与本地打开操作。试验后再决定阈值。

---

## 五、跨宿主适配与联动扩展

### 5.1 Zotero 桌面端联动扩展
拟在现有 Zotero 联动基础上扩展数据集支持，具体写入契约需在测试库验证。
- **条目类型映射**：探测本机 Zotero 版本是否支持 `dataset` 条目类型。若支持，存为 `itemType: "dataset"`；若为旧版不支持，安全降级为 `document`，并在 `extra` 字段中注入：
  ```text
  Type: dataset
  Repository: Zenodo
  DOI: 10.5281/zenodo.1234567
  License: CC-BY-4.0
  Related-DOI: 10.1002/adma.202313513
  ```
- **附件关联**：仅当用户实际下载了数据文件到本地后，才允许将本地文件链接为 Zotero 子附件，严禁把不可下载的 URL 伪造为文件附件。
- **撤销支持**：保留现有 `undo_zotero_save` 版本控制与快照机制。

### 5.2 Obsidian 知识库 Markdown 导出
支持将数据集一键导出为 Obsidian 友好笔记：
- 文件命名：`04-科研学术/数据集/2024-Zenodo-1234567-Ni_gC3N4_catalysis.md`
- Frontmatter 规范：
  ```yaml
  ---
  title: "Dataset for Ni single-atom catalysts on g-C3N4"
  type: dataset
  repository: zenodo
  doi: "10.5281/zenodo.1234567"
  license: "CC-BY-4.0"
  related_papers:
    - "[[10.1002_adma.202313513]]"
  downloaded_files:
    - name: "photocatalytic_h2_rates.csv"
      sha256: "9f83..."
      path: "attachments/datasets/photocatalytic_h2_rates.csv"
  ---
  ```
- 双向链接：自动生成与关联论文的 `[[WikiLink]]`，打通文献与数据闭环。

---

## 六、分期规划与工作量评估

项目采用敏捷迭代，计划总工作量约 **12 ~ 16 人天**：

### 阶段一：核心基础设施与三源接入 (M1, 4~5 人天)
- [ ] 编写 `_datasets.py` 数据规范与去重、验证模块。
- [ ] 编写 `_datacite.py`, `_zenodo.py`, `_figshare.py` 适配器。
- [ ] 编写 `fetch_dataset.py` 防 SSRF 流式下载器与哈希校验。
- [ ] `paper_search.py` 扩展 `datasets` 子命令及 CLI 单元测试。

### 阶段二：MCP 服务集成与批次管理 (M2, 2~3 人天)
- [ ] `scripts/mcp-server.mjs` 新增 `search_datasets`, `lookup_dataset`, `find_related_datasets`, `download_dataset_files`。
- [ ] 扩展 `manage_basket` 与 `state.json`，支持数据集的收藏与持久化。
- [ ] 批次持久化支持 `resource_kind: "dataset"` 并通过 `check_bundle` 校验。

### 阶段三：工作台 UI 界面与交互交付 (M3, 4~5 人天)
- [ ] 在工作台检索方式中增加数据集入口。
- [ ] 复用结果行并与筛选工具栏联动。
- [ ] 实现数据集详情与文件列表视图，支持多级返回栈。
- [ ] 论文详情页内挂载「关联科研数据」原位查询模块。
- [ ] 深色/浅色模式与 360px ~ 1200px 响应式自适应适配。

### 阶段四：跨宿主测试、Zotero 联动与发布验证 (M4, 2~3 人天)
- [ ] 本机 Zotero `dataset` 条目写入与回退测试。
- [ ] DeepSeek Harness 桌面端（iframe CSP 限制下的文件下载与通知）、ZCode 插件环境全场景回归。
- [ ] 按[发布手册](PROJECT_MEMORY.md)核对完整资产清单并执行跨平台测试。

---

## 七、质量保障与测试验收矩阵

### 7.1 离线自动化测试套件
1. **Python 端 (`tests/sanmu-paper-search/`)**:
   - `test_datasets.py`：测试三源同一精确 DOI 合并、Concept DOI 不盲目合并、非 DOI 字段去重。
   - `test_fetch_dataset.py`：测试各种恶意 SSRF URL（`127.0.0.1`, `169.254.169.254`, `file://` 等）被拦截；测试损坏哈希的下载文件被安全清除；测试 `.part` 原子提交。
   - `test_bundle_dataset.py`：测试包含 `datasets.json` 的批次生成与 `manifest.json` SHA-256 校验。
2. **Node.js 端 (`tests/zcode-paper-search/`)**:
   - `test_mcp_datasets.mjs`：测试 MCP 工具参数验证、并发调用排队、状态事务锁更新无脏数据。
   - `test_panel.mjs`：测试数据集表单切换不串顶级 Tab、多级详情返回栈正常运作、文件勾选下载状态流转。

### 7.2 跨宿主视觉与环境验收矩阵

| 宿主环境 | 视口宽度 | 主题模式 | 重点验证项 |
|---|---|---|---|
| **DeepSeek Harness 桌面端** | 360px (极窄侧栏) | 浅色 (Light) | 表单单列折行不溢出，检索方式可操作，长文件名断词换行。 |
| **DeepSeek Harness 桌面端** | 480px (常规侧栏) | 深色 (Dark) | 宿主颜色变量跟随，正文和控件对比度合格，无闪烁。 |
| **ZCode 原生侧边栏** | 400px | 跟随系统深浅 | Webview 内部滚动条平滑，本地文件打开与剪贴板权限正常。 |
| **独立浏览器工作台** | 1200px (宽屏) | 浅色 / 深色 | 结果与文件列表网格自然舒展，详情页左右分区合理，图谱/历史切换自如。 |
