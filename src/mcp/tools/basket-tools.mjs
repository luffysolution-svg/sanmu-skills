import { constants as fsConstants, copyFileSync, existsSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { claimBrowserPdf, importLocalPdf } from "../actions.mjs";
import { ensureSaveDir } from "../config.mjs";
import { exportPapersOrSvgToFile, exportSanitizedBackup, importSanitizedBackup } from "../export-utils.mjs";
import { completeRun, getFullPanelState } from "../panel-state.mjs";
import { computePaperKey, normalizeUserTags, pickCompatibleSources } from "../paper-identity.mjs";
import { enrichPaperAbstractAndMetadata } from "../papers-enrichment.mjs";
import { linkSavedPdf } from "../pdf-store.mjs";
import { makeRunId, runPython, runSearchBundle } from "../python-runner.mjs";
import { FETCH_PDF_PY, RUNS_DIR } from "../runtime-context.mjs";
import { loadState, updateStateTransaction } from "../state.mjs";
import { makeSafeFileStem, openZoteroUriInSystem, readJsonSafe, uniqueDestination, writeJsonSafe } from "../storage.mjs";
import { deletePaperFromLocalZotero, invalidateZoteroProbeCache, savePaperToLocalZotero, setPaperNoteAndTags } from "../zotero.mjs";

const BASKET_TOOLS = [
  {
    name: "resolve_oa_and_pdf",
    description:
      "定位开放获取（OA）全文位置（含 OpenAlex、S2、Unpaywall），从已核实的公开 HTTPS PDF 链接安全下载 PDF 文件，或一键认领浏览器刚下载到本机 Downloads 的 PDF（claim_browser_pdf，自动校验首屏 DOI/标题并按规范重命名归档到 saveDir）。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["resolve_oa", "download_pdf", "claim_browser_pdf", "import_local_pdf"],
          default: "resolve_oa"
        },
        inputIdOrRun: {
          type: "string",
          description: "当 action=resolve_oa 时：传入论文 DOI/稳定 ID，或历史运行批次 ID"
        },
        preserveActiveRun: {
          type: "boolean",
          description: "设为 true 时保持当前主结果，将 OA 定位结果作为 subRun 返回。"
        },
        unpaywall: {
          type: "string",
          enum: ["auto", "never", "required"],
          default: "auto"
        },
        pdfUrl: {
          type: "string",
          description: "当 action=download_pdf 时：公开 HTTPS PDF 直链"
        },
        fallbackUrls: {
          type: "array",
          items: { type: "string" },
          description: "可选。当主链接需要登录或被反爬拦截时，自动依次尝试的备选 OA PDF 链接（如 arXiv / 机构库）"
        },
        doi: { type: "string", description: "可选。用于下载后首屏文字层身份比对的 DOI" },
        title: { type: "string", description: "可选。用于文件命名与下载后首屏文字层身份比对的标题" },
        year: { type: ["integer", "string"], description: "可选。论文发表年份，用于文件命名" },
        paperKey: { type: "string", description: "可选。关联的论文键值，下载成功后自动更新阅读状态" },
        localPdfPath: {
          type: "string",
          description: "当 action=import_local_pdf 时：手动选择的本地 PDF 文件路径"
        },
        saveDir: {
          type: "string",
          description: "可选。PDF 保存的目标文件夹路径（支持工作区相对路径或本地绝对路径，未传时默认保存到配置的导出目录）"
        }
      }
    },
    execute: async (input) => {
      if (input.action === "claim_browser_pdf") {
        return claimBrowserPdf(input);
      }
      if (input.action === "import_local_pdf") {
        return importLocalPdf(input);
      }
      if (input.action === "download_pdf") {
        const cleanUrl = input.pdfUrl ? String(input.pdfUrl).trim() : "";
        const cleanDoi = input.doi ? String(input.doi).trim() : "";
        if (!cleanUrl && !cleanDoi) throw new Error("pdfUrl or doi is required for download_pdf");
        const runId = makeRunId("pdf");
        const outDir = join(RUNS_DIR, runId);
        const args = [];
        if (cleanUrl) args.push(cleanUrl);
        args.push("--out", outDir);
        if (cleanDoi) {
          args.push("--doi", cleanDoi, "--resolve-doi");
        }
        if (input.title) args.push("--title", String(input.title).trim());
        if (Array.isArray(input.fallbackUrls)) {
          for (const fb of input.fallbackUrls) {
            if (fb && String(fb).trim() && String(fb).trim() !== cleanUrl) {
              args.push("--fallback-url", String(fb).trim());
            }
          }
        }
        const pyRes = await runPython(FETCH_PDF_PY, args, 120000);
        if (pyRes.exitCode !== 0 || !existsSync(join(outDir, "acquisition.json"))) {
          throw new Error(
            pyRes.parsed?.error === "not_pdf: response does not start with a PDF header" || pyRes.parsed?.error === "http_error"
              ? "该出版商链接存在反爬验证或仅提供网页预览（非直接 PDF 数据流）。建议点击「查找开放全文」寻找开放获取版本，或在「原文来源」中打开网页下载后再点击「导入已下载 PDF」。"
              : pyRes.parsed?.error || pyRes.stderr || "PDF 下载失败（可能需要机构登录或非直接 PDF 链接），请在「原文来源」中打开网页下载后再点击「导入已下载 PDF」。"
          );
        }

        // Copy verified PDF to user's chosen saveDir with a clean, readable filename and drop duplicate in runs/
        const destDir = ensureSaveDir(input.saveDir);
        const fileStem = makeSafeFileStem(input.year, input.title, input.doi || runId, input.doi || input.paperKey || "");
        const savedPdfPath = uniqueDestination(destDir, `${fileStem}.pdf`, input.doi || input.paperKey || runId);
        const stagedPdf = join(outDir, "paper.pdf");
        copyFileSync(stagedPdf, savedPdfPath, fsConstants.COPYFILE_EXCL);
        if (existsSync(savedPdfPath)) {
          try { rmSync(stagedPdf, { force: true }); } catch {}
        }

        const acqPath = join(outDir, "acquisition.json");
        const acq = readJsonSafe(acqPath, {});
        acq.saved_pdf_path = savedPdfPath;
        acq.saved_dir = destDir;
        acq.file = basename(savedPdfPath);
        writeJsonSafe(acqPath, acq);

        const key = input.paperKey || (input.doi ? `doi:${String(input.doi).toLowerCase()}` : null);
        linkSavedPdf(key, acq);

        const panelState = await getFullPanelState();
        return {
          text: `PDF 已下载保存至：\`${savedPdfPath}\`\n- 首屏身份核验: \`${acq.identity?.status || "未执行"}\``,
          structured: {
            ...panelState,
            lastDownload: {
              runId,
              outDir,
              pdfPath: savedPdfPath,
              savedDir: destDir,
              acquisition: acq
            }
          }
        };
      }

      const target = String(input.inputIdOrRun || "").trim();
      if (!target) throw new Error("inputIdOrRun is required for resolve_oa");
      const candidateRunPath = join(RUNS_DIR, basename(target), "papers.json");
      const isRunInput = existsSync(candidateRunPath);
      const actualInput = isRunInput ? candidateRunPath : target;
      const runId = makeRunId("oa");
      const outDir = join(RUNS_DIR, runId);
      const args = ["oa", actualInput];
      if (!isRunInput) {
        const compatSrcs = pickCompatibleSources(target, false);
        args.push("--sources", compatSrcs.join(","));
      }
      args.push("--unpaywall", input.unpaywall || "auto", "--out", outDir);

      await runSearchBundle(args, outDir, "OA resolution failed");
      const resolvedRaw = readJsonSafe(join(outDir, "papers.json"), []);
      return completeRun(runId, {
        preserveActiveRun: input.preserveActiveRun,
        papers: resolvedRaw,
        updateState(state) {
          if (Array.isArray(resolvedRaw) && resolvedRaw.length > 0) {
            for (const rp of resolvedRaw) {
              const pKey = (resolvedRaw.length === 1 ? input.paperKey : null) || rp.paper_key || computePaperKey(rp);
              if (!pKey) continue;
              const prevEv = state.evidenceMap[pKey] || {};
              const prevEnriched = prevEv.enriched || {};
              const mergedOa = [...(prevEnriched.oa_locations || []), ...(rp.oa_locations || [])];
              state.evidenceMap[pKey] = {
                ...prevEv,
                enriched: {
                  ...prevEnriched,
                  ...(rp.pdfUrl ? { pdfUrl: rp.pdfUrl } : {}),
                  identifiers: { ...(prevEnriched.identifiers || {}), ...(rp.identifiers || {}) },
                  oa_locations: mergedOa
                },
                updatedAt: new Date().toISOString()
              };
              if (Array.isArray(state.basket)) {
                state.basket = state.basket.map((bp) =>
                  (bp.paper_key || computePaperKey(bp)) === pKey
                    ? {
                        ...bp,
                        ...(rp.pdfUrl ? { pdfUrl: rp.pdfUrl } : {}),
                        oa_locations: [...(bp.oa_locations || []), ...(rp.oa_locations || [])]
                      }
                    : bp
                );
              }
            }
          }
        }
      });
    }
  },
  {
    name: "manage_basket",
    description:
      "管理文献收藏篮（Basket）、阅读进度状态（discovered -> metadata_checked -> file_obtained -> identity_checked -> read）、分别保存精读摘要（update_evidence）与个人批注（set_note_tags），补全摘要（enrich_abstract）、导出文件（export_files）、备份与恢复（export_backup / import_backup），以及本机 Zotero 导入、撤销与定位。",
    visibility: ["model", "app"],
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "add",
            "remove",
            "clear",
            "update_evidence",
            "set_note_tags",
            "enrich_abstract",
            "save_to_zotero",
            "batch_save_to_zotero",
            "undo_zotero_save",
            "open_in_zotero",
            "export_files",
            "export_backup",
            "import_backup"
          ],
          default: "add"
        },
        paper: { type: "object", description: "当 action=add / enrich_abstract / save_to_zotero 时传入的论文对象" },
        papers: {
          type: "array",
          items: { type: "object" },
          description: "可选。当 action=add 批量加入收藏篮时传入的多篇论文数组"
        },
        paperKey: { type: "string", description: "当 action=remove / update_evidence / set_note_tags / undo_zotero_save 时的 paper_key" },
        collectionKey: { type: "string", description: "可选。当 action=save_to_zotero 时指定存入的 Zotero 分类 Key" },
        zoteroItemKey: {
          type: "string",
          description: "当 action=open_in_zotero 或 undo_zotero_save 时指定的 Zotero 条目 Key"
        },
        stage: {
          type: "string",
          enum: ["discovered", "metadata_checked", "file_obtained", "identity_checked", "read", "excluded"]
        },
        basis: { type: "string", description: "筛选依据层级，如 metadata_only、abstract、fulltext" },
        reason: { type: "string", description: "入选/排除理由或阅读备注" },
        user_tags: {
          type: "array",
          items: { type: "string" },
          description: "可选。为该文献保存的课题标签列表（如 ['单原子Ni', '光催化析氢']），存入 Zotero 时自动同步为标签"
        },
        readingNote: { type: "string", description: "update_evidence 时保存精读笔记 Markdown 摘要，最多 4000 字，空串清除。与个人批注分开保存。" },
        user_note: {
          type: "string",
          description: "可选。为该文献保存的一句话批注或笔记，存入 Zotero 时自动同步创建为子笔记"
        },
        format: {
          type: "string",
          enum: ["bibtex", "ris", "csv", "markdown", "svg"],
          description: "当 action=export_files 时的导出文件格式"
        },
        tag: {
          type: "string",
          description: "可选。当 action=export_files 或 batch_save_to_zotero 时按收藏篮课题标签筛选"
        },
        svgContent: {
          type: "string",
          description: "当 action=export_files 且 format=svg 时的 SVG 矢量图内容"
        },
        saveDir: {
          type: "string",
          description: "可选。导出或备份目标目录"
        },
        filenameStem: {
          type: "string",
          description: "可选。导出文件名主干（不含扩展名）"
        },
        backupPath: {
          type: "string",
          description: "当 action=import_backup 时的本地备份 JSON 文件路径"
        },
        restoreSettings: {
          type: "boolean",
          default: true,
          description: "当 action=import_backup 时是否同时恢复非密钥配置项"
        }
      },
      required: ["action"]
    },
    execute: async (input) => {
      let state = loadState();
      const act = input.action;
      if (act === "open_in_zotero") {
        const itemKey = String(input.zoteroItemKey || input.paper?.zotero_match?.itemKey || "").trim();
        if (!itemKey) throw new Error("未指定 Zotero 条目 Key");
        const uri = `zotero://select/library/items/${itemKey}`;
        const opened = openZoteroUriInSystem(uri);
        const panelState = await getFullPanelState();
        return {
          text: opened ? `已在 Zotero 桌面端定位打开条目 \`${itemKey}\`` : `请打开链接：${uri}`,
          structured: { ...panelState, zoteroOpened: { itemKey, uri, opened } }
        };
      }
      if (act === "save_to_zotero") {
        if (!input.paper) throw new Error("未提供要存入 Zotero 的论文数据");
        const zRes = await savePaperToLocalZotero(input.paper, input.collectionKey || "");
        const key = input.paper.paper_key || computePaperKey(input.paper);
        updateStateTransaction((latestState) => {
          const prev = latestState.evidenceMap[key] || {};
          latestState.evidenceMap[key] = {
            ...prev,
            zoteroUndoneKey: null,
            zoteroUndoneAt: null,
            zoteroMatch: {
              matched: true,
              itemKey: zRes.itemKey,
              attachmentKey: zRes.attachmentKey || null,
              noteKey: zRes.noteKey || null,
              createdZoteroItems: zRes.createdZoteroItems || [zRes.itemKey],
              createdByPlugin: Boolean(latestState.zoteroImports?.[zRes.itemKey]),
              undoAvailable: Boolean(latestState.zoteroImports?.[zRes.itemKey]),
              selectUri: zRes.selectUri,
              collections: zRes.collections || []
            },
            updatedAt: new Date().toISOString()
          };
          if (!zRes.alreadyExists && zRes.undoAvailable) {
            latestState.lastZoteroImport = {
              paperKey: key,
              itemKey: zRes.itemKey,
              attachmentKey: zRes.attachmentKey || null,
              noteKey: zRes.noteKey || null,
              createdZoteroItems: zRes.createdZoteroItems || [zRes.itemKey],
              title: input.paper.title || key,
              timestamp: new Date().toISOString()
            };
          }
        });
        const panelState = await getFullPanelState();
        return {
          text: zRes.alreadyExists
            ? `该论文已存在于本机 Zotero 库中（Key: \`${zRes.itemKey}\`）。`
            : `已成功将论文存入本机 Zotero（Key: \`${zRes.itemKey}\`${zRes.pdfAttached ? "，并已自动上传附加本地 PDF 全文" : ""}${zRes.noteCreated ? "，并已同步创建批注子笔记" : ""}）。支持随时点击「撤销导入」撤回。`,
          structured: { ...panelState, zoteroSaveResult: { ...zRes, paperKey: key } }
        };
      }
      if (act === "batch_save_to_zotero") {
        let targets = Array.isArray(input.papers) && input.papers.length ? input.papers : state.basket || [];
        if ((!Array.isArray(input.papers) || !input.papers.length) && input.tag) {
          const cleanTag = String(input.tag).trim().toLowerCase();
          targets = targets.filter((p) => {
            const k = p.paper_key || computePaperKey(p);
            const tags = normalizeUserTags([...(p.user_tags || []), ...(state.evidenceMap?.[k]?.user_tags || [])]);
            return tags.some((t) => t.toLowerCase() === cleanTag);
          });
        }
        if (!targets.length) throw new Error("没有可批量存入 Zotero 的文献。");
        let savedCount = 0;
        let existingCount = 0;
        const failures = [];
        const savedResults = [];
        for (const paperItem of targets) {
          if (!paperItem || typeof paperItem !== "object") continue;
          const key = paperItem.paper_key || computePaperKey(paperItem);
          try {
            const zRes = await savePaperToLocalZotero(paperItem, input.collectionKey || "");
            if (zRes.alreadyExists) existingCount++;
            else savedCount++;
            savedResults.push({ key, paper: paperItem, zRes });
          } catch (err) {
            failures.push({ paperKey: key, title: paperItem.title || key, error: err?.message || String(err) });
          }
        }
        if (savedResults.length) {
          updateStateTransaction((latestState) => {
            for (const { key, paper: pItem, zRes } of savedResults) {
              const prev = latestState.evidenceMap[key] || {};
              latestState.evidenceMap[key] = {
                ...prev,
                zoteroUndoneKey: null,
                zoteroUndoneAt: null,
                zoteroMatch: {
                  matched: true,
                  itemKey: zRes.itemKey,
                  attachmentKey: zRes.attachmentKey || null,
                  noteKey: zRes.noteKey || null,
                  createdZoteroItems: zRes.createdZoteroItems || [zRes.itemKey],
                  createdByPlugin: Boolean(latestState.zoteroImports?.[zRes.itemKey]),
                  undoAvailable: Boolean(latestState.zoteroImports?.[zRes.itemKey]),
                  selectUri: zRes.selectUri,
                  collections: zRes.collections || []
                },
                updatedAt: new Date().toISOString()
              };
              if (!zRes.alreadyExists && zRes.undoAvailable) {
                latestState.lastZoteroImport = {
                  paperKey: key,
                  itemKey: zRes.itemKey,
                  attachmentKey: zRes.attachmentKey || null,
                  noteKey: zRes.noteKey || null,
                  createdZoteroItems: zRes.createdZoteroItems || [zRes.itemKey],
                  title: pItem.title || key,
                  timestamp: new Date().toISOString()
                };
              }
            }
          });
        }
        const panelState = await getFullPanelState();
        const summary = {
          total: targets.length,
          savedCount,
          existingCount,
          failedCount: failures.length,
          failures
        };
        return {
          text: `批量存入 Zotero 完成：新增 ${savedCount} 篇，已存在跳过 ${existingCount} 篇${failures.length ? `，失败 ${failures.length} 篇` : ""}。`,
          structured: { ...panelState, batchZoteroResult: summary }
        };
      }
      if (act === "export_files") {
        const exp = exportPapersOrSvgToFile(input);
        return {
          text: `已导出 ${exp.format.toUpperCase()} 文件（共 ${exp.count} 项）至：\`${exp.exportedPath}\``,
          structured: { exportResult: exp }
        };
      }
      if (act === "export_backup") {
        const bk = exportSanitizedBackup(input);
        return {
          text: `已导出脱敏数据备份（收藏 ${bk.basketCount} 篇，阅读记录 ${bk.evidenceCount} 条，不含 API 密钥）至：\`${bk.exportedPath}\``,
          structured: { backupResult: bk }
        };
      }
      if (act === "import_backup") {
        const res = importSanitizedBackup(input);
        invalidateZoteroProbeCache();
        const panelState = await getFullPanelState();
        return {
          text: `已从备份恢复数据：新增收藏 ${res.basketAdded} 篇，合并阅读记录 ${res.evidenceMerged} 条${res.restoredSettingsKeys.length ? `，同步设置 ${res.restoredSettingsKeys.length} 项` : ""}。`,
          structured: { ...panelState, restoreResult: res }
        };
      }
      if (act === "undo_zotero_save") {
        const targetKey = String(
          input.zoteroItemKey ||
            (input.paperKey && state.evidenceMap[input.paperKey]?.zoteroMatch?.itemKey) ||
            state.lastZoteroImport?.itemKey ||
            ""
        ).trim();
        const importRecord = state.zoteroImports?.[targetKey];
        if (!importRecord || (input.paperKey && importRecord.paperKey !== input.paperKey)) {
          throw new Error("该条目没有对应的插件创建核验记录，拒绝删除既有 Zotero 文献。");
        }
        const pKey = importRecord.paperKey;
        if (!targetKey) {
          throw new Error("未找到可撤销的 Zotero 导入记录（请传入 zoteroItemKey 或先执行一次存入 Zotero）。");
        }
        const delRes = await deletePaperFromLocalZotero(targetKey, importRecord);
        invalidateZoteroProbeCache(pKey);
        updateStateTransaction((latestState) => {
          delete latestState.zoteroImports[targetKey];
          if (pKey && latestState.evidenceMap[pKey]) {
            delete latestState.evidenceMap[pKey].zoteroMatch;
            latestState.evidenceMap[pKey].zoteroUndoneKey = targetKey;
            latestState.evidenceMap[pKey].zoteroUndoneAt = Date.now();
            latestState.evidenceMap[pKey].updatedAt = new Date().toISOString();
          }
          for (const [k, ev] of Object.entries(latestState.evidenceMap || {})) {
            if (ev?.zoteroMatch?.itemKey === targetKey) {
              delete latestState.evidenceMap[k].zoteroMatch;
              latestState.evidenceMap[k].zoteroUndoneKey = targetKey;
              latestState.evidenceMap[k].zoteroUndoneAt = Date.now();
            }
          }
          if (latestState.lastZoteroImport?.itemKey === targetKey) {
            latestState.lastZoteroImport = null;
          }
        });
        const panelState = await getFullPanelState();
        return {
          text: `已撤销导入并从本机 Zotero 库中移除条目 \`${targetKey}\`。`,
          structured: { ...panelState, zoteroUndoResult: { ...delRes, paperKey: pKey } }
        };
      }
      if (act === "enrich_abstract") {
        if (!input.paper) throw new Error("未提供要补全摘要的论文数据");
        const key = input.paper.paper_key || computePaperKey(input.paper);
        const enriched = await enrichPaperAbstractAndMetadata(input.paper);
        updateStateTransaction((latestState) => {
          const prev = latestState.evidenceMap[key] || {};
          latestState.evidenceMap[key] = {
            ...prev,
            stage:
              prev.stage && prev.stage !== "discovered"
                ? prev.stage
                : enriched.abstract
                  ? "metadata_checked"
                  : "discovered",
            enriched: { ...(prev.enriched || {}), ...enriched },
            updatedAt: new Date().toISOString()
          };
          // Also update basket if present
          if (Array.isArray(latestState.basket)) {
            latestState.basket = latestState.basket.map((bp) =>
              (bp.paper_key || computePaperKey(bp)) === key ? { ...bp, ...enriched } : bp
            );
          }
        });
        const panelState = await getFullPanelState();
        return {
          text: enriched.abstract
            ? `已跨源补全《${input.paper.title}》的完整摘要与题录信息。`
            : `已跨源补全题录信息（当前公开源暂未收录该文摘要文本）。`,
          structured: { ...panelState, enrichedPaperKey: key, enrichedData: enriched }
        };
      }
      updateStateTransaction((latestState) => {
        if (act === "add" && (input.paper || (Array.isArray(input.papers) && input.papers.length))) {
          const itemsToAdd = Array.isArray(input.papers) && input.papers.length ? input.papers : [input.paper];
          for (const pItem of itemsToAdd) {
            if (!pItem || typeof pItem !== "object") continue;
            const key = pItem.paper_key || computePaperKey(pItem);
            const mergedTags = input.user_tags !== undefined
              ? normalizeUserTags(input.user_tags)
              : pItem.user_tags !== undefined
                ? normalizeUserTags(pItem.user_tags)
                : undefined;
            const mergedNote = input.user_note !== undefined
              ? String(input.user_note ?? "").trim()
              : pItem.user_note !== undefined
                ? String(pItem.user_note ?? "").trim()
                : undefined;
            if (mergedTags !== undefined || mergedNote !== undefined) {
              setPaperNoteAndTags(latestState, key, mergedTags, mergedNote, pItem);
            }
            const exists = latestState.basket.some((p) => (p.paper_key || computePaperKey(p)) === key);
            if (!exists) {
              latestState.basket.push({
                ...pItem,
                paper_key: key,
                ...(mergedTags !== undefined ? { user_tags: mergedTags } : {}),
                ...(mergedNote !== undefined ? { user_note: mergedNote } : {})
              });
            } else if (mergedTags !== undefined || mergedNote !== undefined) {
              latestState.basket = latestState.basket.map((bp) =>
                (bp.paper_key || computePaperKey(bp)) === key
                  ? {
                      ...bp,
                      ...(mergedTags !== undefined ? { user_tags: mergedTags } : {}),
                      ...(mergedNote !== undefined ? { user_note: mergedNote } : {})
                    }
                  : bp
              );
            }
          }
        } else if (act === "remove" && input.paperKey) {
          latestState.basket = latestState.basket.filter(
            (p) => (p.paper_key || computePaperKey(p)) !== input.paperKey
          );
        } else if (act === "clear") {
          latestState.basket = [];
        } else if ((act === "update_evidence" || act === "set_note_tags") && (input.paperKey || input.paper)) {
          const targetKey = String(input.paperKey || input.paper?.paper_key || computePaperKey(input.paper)).trim();
          const prev = latestState.evidenceMap[targetKey] || {};
          latestState.evidenceMap[targetKey] = {
            ...prev,
            ...(input.readingNote !== undefined ? { readingNote: input.readingNote.trim() } : {}),
            ...(input.stage ? { stage: input.stage } : {}),
            ...(input.basis ? { basis: input.basis } : {}),
            ...(input.reason !== undefined ? { reason: input.reason } : {}),
            updatedAt: new Date().toISOString()
          };
          if (act === "set_note_tags" || input.user_tags !== undefined || input.user_note !== undefined) {
            setPaperNoteAndTags(latestState, targetKey, input.user_tags, input.user_note, input.paper);
          }
        }
      });
      const panelState = await getFullPanelState();
      return {
        text: `收藏篮与阅读进度已更新（当前收藏共 ${panelState.basket.length} 篇文献）。`,
        structured: panelState
      };
    }
  }
];

export { BASKET_TOOLS };
