import { manageDoc2mdAction, startOrRunDoc2mdJob } from "../actions.mjs";
import { previewDocument } from "../document-preview.mjs";
import { listZoteroPdfItems, pickSystemPath } from "../doc2md-files.mjs";
import { getFullPanelState } from "../panel-state.mjs";

const DOC2MD_TOOLS = [
  {
    name: "pick_system_path",
    description:
      "调起本机系统原生文件或文件夹选择对话框（供工作台选择本地 PDF / PPTX / JSON / 图片文件或输出目录，并自动探测同目录关联的 SI PDF 或 PPTX）。",
    visibility: ["app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["file", "files", "folder"],
          default: "file",
          description: "选择模式：file（单选文件）、files（多选文件）、folder（选择文件夹）"
        },
        filter: {
          type: "string",
          enum: ["pdf_pptx", "pdf", "pptx", "json", "image", "all"],
          default: "pdf_pptx",
          description: "文件扩展名过滤器"
        },
        title: { type: "string", description: "系统选择窗口标题" },
        initialDir: { type: "string", description: "可选。初始打开的目录路径" }
      }
    },
    execute: async (input) => {
      const picked = await pickSystemPath(input || {});
      return {
        text: picked.canceled
          ? "已取消文件/目录选择。"
          : `已选择路径：\`${picked.path}\``,
        structured: picked
      };
    }
  },
  {
    name: "list_zotero_pdf_items",
    description:
      "从本机 Zotero 桌面端检索条目并提取已关联的本地 PDF 附件路径（自动区分主文 PDF 与补充材料 SI PDF）及完整题录元数据，供文档解析直接点选 Zotero 文献转换 Markdown。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        collectionKey: { type: "string", description: "可选。Zotero 分类 Key（留空查询文库全部条目）" },
        query: { type: "string", description: "可选。按标题、作者、年份或 DOI 搜索过滤" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        onlyWithPdf: {
          type: "boolean",
          default: true,
          description: "是否仅返回带有本地可用 PDF 附件的 Zotero 条目（默认 true）"
        }
      }
    },
    execute: async (input) => {
      const zotRes = await listZoteroPdfItems(input || {});
      const panelState = await getFullPanelState();
      const itemLines = (zotRes.items || []).map(
        (it, idx) =>
          `${idx + 1}. [${it.itemKey}] **${it.title}** (${it.year || "n.d."})${it.doi ? ` | DOI: \`${it.doi}\`` : ""}\n   - 主文 PDF: ${it.mainPdfPath ? `\`${it.mainPdfPath}\`` : "无"}${it.siPdfPath ? `\n   - 补充材料 SI PDF: \`${it.siPdfPath}\`` : ""}`
      );
      return {
        text: zotRes.zoteroOnline
          ? `已从本机 Zotero 读取到 ${zotRes.items.length} 条含本地 PDF 的文献条目：\n\n${itemLines.join("\n")}`
          : zotRes.message || "本机 Zotero 未在线。",
        structured: {
          ...panelState,
          zoteroPdfList: zotRes
        }
      };
    }
  },
  {
    name: "run_doc2md",
    description:
      "调用 sanmu-doc2md 将本地 PDF、补充材料（SI PDF）、PPTX 课件或长篇教材转换为保留 LaTeX 公式、高清原图和页码溯源的 Obsidian 兼容 Markdown 知识库（支持 MinerU 云端高精度 OCR、本地原生极速提取与复用已有 OCR 结果，自动执行结构与 KaTeX 公式校验）。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["research", "slides", "book"],
          default: "research",
          description: "解析模式：research（科研论文+SI双链入库）、slides（PPTX/PDF 课件转讲义笔记）、book（长篇教材切片与按章拆分）"
        },
        ocrEngine: {
          type: "string",
          enum: ["mineru", "local_fast", "existing_raw"],
          default: "mineru",
          description: "解析引擎：mineru（MinerU 云端 OCR，默认会上传文档并消耗额度）、local_fast（PyMuPDF/PPTX 本地原生文字与内嵌图直提，免 Token）、existing_raw（复用已有 raw/ OCR 目录直接装配）"
        },
        pdfPath: { type: "string", description: "主文档 PDF 本地路径（或工作区相对路径）" },
        siPdfPath: {
          type: "string",
          description: "可选。补充材料 (SI) PDF 本地路径（research 模式下自动建立主文与 SI 双向 [[WikiLink]] 及独立 supplemental: 图表命名空间）"
        },
        pptxPath: {
          type: "string",
          description: "可选。课件模式 (slides) 下的源 PPTX 文件路径（用于自动校对替换 OCR 错字并提取未裁剪内嵌原图）"
        },
        existingRawDir: {
          type: "string",
          description: "可选。当 ocrEngine=existing_raw 时，指定已有的 MinerU OCR raw 目录路径"
        },
        chaptersJsonPath: {
          type: "string",
          description: "可选。教材模式 (book) 下的 chapters.json 章节定义文件路径（未传时自动从 PDF 书签目录或分片边界生成）"
        },
        language: {
          type: "string",
          enum: ["en", "ch"],
          description: "OCR 识别语言声明：en（英文论文默认）或 ch（中文课件/教材默认）"
        },
        autoRepairs: {
          type: "boolean",
          default: true,
          description: "是否自动缝合高置信度的同页多面板碎图（默认 true）"
        },
        keepTableImages: {
          type: "boolean",
          default: true,
          description: "是否同时保留复杂表格/化学环结构的原版裁图以便核对（默认 true）"
        },
        agentIndex: {
          type: "boolean",
          default: false,
          description: "是否额外生成供 Agent 分层检索用的 agent/ 索引与原页映射（--agent-index）"
        },
        readingOrder: {
          type: "string",
          enum: ["source", "geometry"],
          default: "source",
          description: "双栏/页面阅读顺序：source（保持 OCR 物理流顺序，默认）或 geometry（几何重排）"
        },
        chunkSize: {
          type: "integer",
          minimum: 10,
          maximum: 200,
          default: 96,
          description: "教材模式 (book) 下的单次切片页数上限（默认 96 页）"
        },
        bookSplitOnly: {
          type: "boolean",
          default: false,
          description: "教材模式 (book) 下是否仅执行切片与云端 OCR 并预生成章节草稿，留待核对章节表后再装配"
        },
        autoDetectSi: {
          type: "boolean",
          default: true,
          description: "是否自动检测同目录下的 -SI.pdf 补充材料文件（默认 true）"
        },
        saveDir: {
          type: "string",
          description: "可选。解析产出的 Markdown 知识库存放父目录（支持工作区相对路径或任意本地绝对路径，默认保存到配置的文档解析目录）"
        },
        outputFolderName: {
          type: "string",
          description: "可选。自定义输出子文件夹名称（未传时按『第一作者 等 - 年份 - 标题』自动生成）"
        },
        paperKey: {
          type: "string",
          description: "可选。关联的检索/收藏篮论文键值，解析完成后自动绑定 Markdown 路径并更新阅读状态"
        },
        zoteroItemKey: {
          type: "string",
          description: "可选。关联的本机 Zotero 条目 Key"
        },
        metadata: {
          type: "object",
          description: "可选。关联的论文或 Zotero 题录元数据（title, authors, year, date, doi, journal, publication_title, abstract, url, zotero_item_uri）"
        },
        async: {
          type: "boolean",
          description: "可选。设为 true 时在后台异步执行并立即返回任务 ID 供面板轮询进度"
        }
      }
    },
    execute: async (input) => {
      return await startOrRunDoc2mdJob(input || {});
    }
  },
  {
    name: "manage_doc2md",
    description:
      "管理文档解析任务与后续操作：支持按任务读取本地 Markdown 和图片摘要 (excerpt)、查询进度 (status)、按 jobId 请求停止 (cancel)、继续原任务 (resume)、修改章节表/修复表后重新装配 (rebuild)、独立执行结构与 KaTeX 公式校验 (validate)、启动/停止本地 KaTeX 渲染预览服务 (preview / stop_preview)、删除任务记录 (delete / clear_all) 及环境自检 (doctor)。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["excerpt", "status", "resume", "rebuild", "validate", "preview", "stop_preview", "cancel", "delete", "clear_all", "doctor"],
          default: "status"
        },
        jobId: { type: "string", description: "目标文档解析任务 ID" },
        outDir: { type: "string", description: "可选。当 action=validate / preview / stop_preview 时直接指定的知识库输出目录" },
        chaptersJsonPath: { type: "string", description: "可选。当 action=rebuild 时传入修订后的 chapters.json 路径" },
        repairsJsonPath: { type: "string", description: "可选。当 action=rebuild 时传入回源核对后的 repairs.json 路径" },
        port: { type: "integer", minimum: 1024, maximum: 65535, description: "可选。KaTeX 预览服务端口（默认 8766）" },
        openInBrowser: { type: "boolean", description: "启动预览服务时是否自动在系统默认浏览器中打开（默认 true）" },
        async: { type: "boolean", description: "可选。resume / rebuild 是否在后台异步运行" }
      }
    },
    execute: async (input) => {
      if (input.action === "excerpt") {
        return { text: "已读取解析稿片段。", structured: { excerpt: previewDocument(input.jobId) } };
      }
      return await manageDoc2mdAction(input || {});
    }
  }
];

export { DOC2MD_TOOLS };
