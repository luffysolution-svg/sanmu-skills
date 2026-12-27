import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getEffectiveConfig } from "./config.mjs";
import { normalizeDoi } from "./paper-identity.mjs";
import { resolveEnvPath, workspaceRoot } from "./runtime-context.mjs";
import { assertReadablePath, isAbsolutePath, resolveWorkspacePath } from "./storage.mjs";
import { fetchZoteroCollectionsMap } from "./zotero.mjs";

function sanitizeDoc2mdTitle(title, maxLen = 100) {
  let t = String(title || "").replace(/:/g, " - ");
  t = t.replace(/[\\/*?"<>|\r\n\t]+/g, "_").replace(/\s+/g, " ").trim();
  if (t.length > maxLen) {
    t = t.slice(0, maxLen).replace(/[ .\-_]+$/, "");
  }
  return t;
}

function formatZoteroBasenameJs(metadata, fallbackStem = "document") {
  let firstCreator = "";
  let year = "";
  let rawTitle = "";
  if (metadata && typeof metadata === "object") {
    let data = metadata.metadata || metadata;
    if (data && typeof data === "object" && data.data && typeof data.data === "object") {
      data = data.data;
    }
    const creators =
      (Array.isArray(data.creators)
        ? data.creators.filter((c) => c && typeof c === "object" && (c.creatorType || "author") === "author")
        : null) ||
      (Array.isArray(data.authors) ? data.authors : null) ||
      (Array.isArray(metadata.authors) ? metadata.authors : []);
    if (Array.isArray(creators) && creators.length > 0) {
      const first = creators[0];
      const multi = creators.length > 1;
      let name = "";
      if (first && typeof first === "object") {
        name = first.lastName || first.name || first.firstName || "";
        if (!first.lastName && name && !/[\u4e00-\u9fff]/.test(name)) {
          const s = String(name).trim();
          name = s.includes(",") ? s.split(",")[0].trim() : s.split(/\s+/).pop() || s;
        }
      } else if (typeof first === "string") {
        const s = first.trim();
        if (s.includes(",")) {
          name = s.split(",")[0].trim();
        } else if (/[\u4e00-\u9fff]/.test(s)) {
          name = s;
        } else {
          const parts = s.split(/\s+/);
          name = parts[parts.length - 1] || s;
        }
      }
      name = String(name || "").trim();
      if (name) {
        firstCreator = multi ? `${name} 等` : name;
      }
    }
    const dateStr = String(data.date || metadata.date || data.year || metadata.year || "");
    const mYear = dateStr.match(/(?:19|20)\d{2}/);
    if (mYear) year = mYear[0];
    rawTitle = String(data.title || metadata.title || "").trim();
  }
  if (!rawTitle) {
    rawTitle = String(fallbackStem || "document").trim();
  }
  const title = rawTitle ? sanitizeDoc2mdTitle(rawTitle, 68) : "";
  const parts = [firstCreator, year, title].filter(Boolean);
  if (!parts.length) return sanitizeDoc2mdTitle(fallbackStem || "document", 68);
  return sanitizeDoc2mdTitle(parts.join(" - "), 84);
}

function isSupplementalFilename(name) {
  const stem = basename(String(name || ""), extname(String(name || ""))).toLowerCase();
  return [
    "-si",
    "_si",
    ".si",
    "si.",
    "supporting",
    "supplement",
    "suppl",
    "supp",
    "appendix",
    "mmc1",
    "moesm",
    "_esm",
    "-esm",
    "补充",
    "附图"
  ].some((m) => stem.includes(m));
}

function inspectLocalDocumentFile(rawPath) {
  if (!rawPath || typeof rawPath !== "string" || !rawPath.trim()) return null;
  const fullPath = resolveWorkspacePath(rawPath.trim());
  assertReadablePath(fullPath);
  if (!existsSync(fullPath)) return null;
  const st = statSync(fullPath);
  if (st.isDirectory()) {
    return {
      path: fullPath,
      name: basename(fullPath),
      isDirectory: true,
      size: 0
    };
  }
  const ext = extname(fullPath).toLowerCase();
  const stem = basename(fullPath, ext);
  const dir = dirname(fullPath);
  let siblingPdfPath = null;
  let siblingPptxPath = null;
  let siblingSiPdfPath = null;
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    const stemLower = stem.toLowerCase().trim();
    const selfIsSi = isSupplementalFilename(basename(fullPath));
    const exactSiCandidates = [];
    const prefixSiCandidates = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const candPath = join(dir, entry.name);
      if (candPath === fullPath) continue;
      const candExt = extname(entry.name).toLowerCase();
      const candStem = basename(entry.name, candExt);
      const candStemLower = candStem.toLowerCase().trim();
      if (ext === ".pptx" && candExt === ".pdf" && candStemLower === stemLower) {
        siblingPdfPath = candPath;
      } else if (ext === ".pdf" && candExt === ".pptx" && candStemLower === stemLower) {
        siblingPptxPath = candPath;
      } else if (ext === ".pdf" && candExt === ".pdf" && !selfIsSi && isSupplementalFilename(entry.name)) {
        const strippedPrefix = candStemLower
          .replace(/[-_.\s]*(?:si|suppl|supporting|supplement|appendix|mmc\d*|moesm\d*|esm|补充|附图).*$/i, "")
          .trim();
        // Reject empty stripped prefix (e.g., "Supplement.pdf" -> "") so startsWith("") never matches everything
        if (!strippedPrefix) continue;
        if (strippedPrefix === stemLower) {
          exactSiCandidates.push({ path: candPath, candStemLower });
        } else if (
          candStemLower.startsWith(stemLower) &&
          /^[-_.\s]/.test(candStemLower.slice(stemLower.length))
        ) {
          prefixSiCandidates.push({ path: candPath, candStemLower });
        } else if (
          strippedPrefix.length >= 6 &&
          stemLower.startsWith(strippedPrefix) &&
          /^[-_.\s]/.test(stemLower.slice(strippedPrefix.length))
        ) {
          prefixSiCandidates.push({ path: candPath, candStemLower });
        }
      }
    }
    if (exactSiCandidates.length === 1) {
      siblingSiPdfPath = exactSiCandidates[0].path;
    } else if (exactSiCandidates.length > 1) {
      const canonicalHit = exactSiCandidates.filter(
        (c) => c.candStemLower === `${stemLower}-si` || c.candStemLower === `${stemLower}_si`
      );
      if (canonicalHit.length === 1) {
        siblingSiPdfPath = canonicalHit[0].path;
      }
    } else if (prefixSiCandidates.length === 1) {
      siblingSiPdfPath = prefixSiCandidates[0].path;
    }
  } catch {}
  return {
    path: fullPath,
    name: basename(fullPath),
    stem,
    ext,
    size: st.size,
    isDirectory: false,
    dir,
    siblingPdfPath,
    siblingPptxPath,
    siblingSiPdfPath
  };
}

function runDialogProcess(cmd, args, options = {}) {
  const timeoutMs = Number(options.timeout) || 180000;
  return new Promise((resolvePromise) => {
    let stdout = "";
    let settled = false;
    let timer = null;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolvePromise({ status, stdout });
    };
    let child;
    try {
      child = spawn(cmd, args, {
        windowsHide: options.windowsHide !== false,
        env: options.env || process.env,
        stdio: ["ignore", "pipe", "ignore"]
      });
    } catch {
      return finish(1);
    }
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      if (stdout.length < 65536) stdout += chunk;
    });
    child.once("error", () => finish(1));
    child.once("close", (code) => finish(code ?? 1));
    timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(124);
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
  });
}

async function pickSystemPath(input = {}) {
  const mode = ["file", "files", "folder"].includes(input.mode) ? input.mode : "file";
  const filterKey = input.filter || "pdf_pptx";
  const filterMap = {
    pdf_pptx: "Academic Documents (*.pdf;*.pptx)|*.pdf;*.pptx|PDF Files (*.pdf)|*.pdf|PowerPoint Slides (*.pptx)|*.pptx|All Files (*.*)|*.*",
    pdf: "PDF Documents (*.pdf)|*.pdf|All Files (*.*)|*.*",
    pptx: "PowerPoint Slides (*.pptx)|*.pptx|All Files (*.*)|*.*",
    json: "JSON Files (*.json)|*.json|All Files (*.*)|*.*",
    image: "Image Files (*.png;*.jpg;*.jpeg;*.webp;*.svg)|*.png;*.jpg;*.jpeg;*.webp;*.svg|All Files (*.*)|*.*",
    all: "All Files (*.*)|*.*"
  };
  const winFilter = filterMap[filterKey] || filterMap.pdf_pptx;
  const dialogTitle = String(
    input.title || (mode === "folder" ? "选择存放文件夹" : "选择待解析的学术文档 (PDF / PPTX)")
  ).slice(0, 120);
  const rawInitDir = input.initialDir ? String(input.initialDir).trim() : "";
  const initialDir = rawInitDir ? resolveWorkspacePath(rawInitDir) : workspaceRoot();
  const validInitDir = existsSync(initialDir) ? initialDir : workspaceRoot();

  let chosenPaths = [];
  let canceled = false;

  const testOverride = resolveEnvPath(process.env.SANMU_TEST_PICK_PATH);
  if (testOverride) {
    if (testOverride === "__CANCEL__") {
      canceled = true;
    } else if (testOverride.startsWith("[")) {
      try {
        chosenPaths = JSON.parse(testOverride).map((p) => String(p));
      } catch {
        chosenPaths = [testOverride];
      }
    } else {
      chosenPaths = [testOverride];
    }
  } else if (process.platform === "win32") {
    const psScript = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "Add-Type -AssemblyName System.Windows.Forms",
      "[System.Windows.Forms.Application]::EnableVisualStyles()",
      "$top = New-Object System.Windows.Forms.Form",
      "$top.TopMost = $true",
      "$top.ShowInTaskbar = $false",
      "$top.WindowState = 'Minimized'",
      "$mode = $env:SANMU_DLG_MODE",
      "if ($mode -eq 'folder') {",
      "  $picked = $null",
      "  try {",
      "    $dlg = New-Object System.Windows.Forms.OpenFileDialog",
      "    $dlg.Title = $env:SANMU_DLG_TITLE",
      "    $dlg.ValidateNames = $false",
      "    $dlg.CheckFileExists = $false",
      "    $dlg.CheckPathExists = $true",
      "    $dlg.FileName = '选择此文件夹'",
      "    if ($env:SANMU_DLG_INIT_DIR -and (Test-Path -LiteralPath $env:SANMU_DLG_INIT_DIR)) { $dlg.InitialDirectory = $env:SANMU_DLG_INIT_DIR }",
      "    if ($dlg.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileName) {",
      "      $picked = Split-Path -LiteralPath $dlg.FileName -Parent",
      "    }",
      "  } catch {",
      "    $fb = New-Object System.Windows.Forms.FolderBrowserDialog",
      "    $fb.Description = $env:SANMU_DLG_TITLE",
      "    $fb.ShowNewFolderButton = $true",
      "    if ($env:SANMU_DLG_INIT_DIR -and (Test-Path -LiteralPath $env:SANMU_DLG_INIT_DIR)) { $fb.SelectedPath = $env:SANMU_DLG_INIT_DIR }",
      "    if ($fb.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK -and $fb.SelectedPath) { $picked = $fb.SelectedPath }",
      "  }",
      "  if ($picked) {",
      "    Write-Output (@{ canceled = $false; paths = @($picked) } | ConvertTo-Json -Compress)",
      "  } else {",
      "    Write-Output '{\"canceled\":true,\"paths\":[]}'",
      "  }",
      "} else {",
      "  $dlg = New-Object System.Windows.Forms.OpenFileDialog",
      "  $dlg.Title = $env:SANMU_DLG_TITLE",
      "  $dlg.Multiselect = ($mode -eq 'files')",
      "  $dlg.Filter = $env:SANMU_DLG_FILTER",
      "  if ($env:SANMU_DLG_INIT_DIR -and (Test-Path -LiteralPath $env:SANMU_DLG_INIT_DIR)) {",
      "    $dlg.InitialDirectory = $env:SANMU_DLG_INIT_DIR",
      "  }",
      "  $res = $dlg.ShowDialog($top)",
      "  if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.FileNames.Count -gt 0) {",
      "    Write-Output (@{ canceled = $false; paths = @($dlg.FileNames) } | ConvertTo-Json -Compress)",
      "  } else {",
      "    Write-Output '{\"canceled\":true,\"paths\":[]}'",
      "  }",
      "}",
      "$top.Dispose()"
    ].join("\n");

    const res = await runDialogProcess("powershell.exe", ["-NoProfile", "-STA", "-Command", psScript], {
      windowsHide: true,
      timeout: 180000,
      env: {
        ...process.env,
        SANMU_DLG_MODE: mode,
        SANMU_DLG_FILTER: winFilter,
        SANMU_DLG_TITLE: dialogTitle,
        SANMU_DLG_INIT_DIR: validInitDir
      }
    });
    const outText = String(res.stdout || "").trim().split(/\r?\n/).pop() || "";
    if (outText) {
      try {
        const parsed = JSON.parse(outText);
        canceled = Boolean(parsed.canceled);
        chosenPaths = Array.isArray(parsed.paths) ? parsed.paths.map((p) => String(p)).filter(Boolean) : [];
      } catch {
        canceled = true;
      }
    } else {
      canceled = true;
    }
  } else if (process.platform === "darwin") {
    const extByFilter = {
      pdf_pptx: ["pdf", "pptx"],
      pdf: ["pdf"],
      pptx: ["pptx"],
      json: ["json"],
      image: ["png", "jpg", "jpeg", "webp", "svg"]
    };
    const locClause = existsSync(validInitDir) ? ` default location POSIX file ${JSON.stringify(validInitDir)}` : "";
    const typeList = extByFilter[filterKey];
    const typeClause = typeList ? ` of type {${typeList.map((e) => JSON.stringify(e)).join(", ")}}` : "";
    const osa =
      mode === "folder"
        ? `POSIX path of (choose folder with prompt ${JSON.stringify(dialogTitle)}${locClause})`
        : mode === "files"
          ? [
              `set pickedList to choose file with prompt ${JSON.stringify(dialogTitle)}${typeClause}${locClause} with multiple selections allowed`,
              `set outLines to ""`,
              `repeat with f in pickedList`,
              `  set outLines to outLines & (POSIX path of f) & linefeed`,
              `end repeat`,
              `return outLines`
            ].join("\n")
          : `POSIX path of (choose file with prompt ${JSON.stringify(dialogTitle)}${typeClause}${locClause})`;
    const res = await runDialogProcess("osascript", ["-e", osa], { timeout: 180000 });
    if (res.status === 0 && res.stdout && res.stdout.trim()) {
      chosenPaths = res.stdout.trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    } else {
      canceled = true;
    }
  } else {
    const zFilterMap = {
      pdf_pptx: "Academic Documents | *.pdf *.pptx",
      pdf: "PDF Documents | *.pdf",
      pptx: "PowerPoint Slides | *.pptx",
      json: "JSON Files | *.json",
      image: "Image Files | *.png *.jpg *.jpeg *.webp *.svg"
    };
    const zArgs = ["--file-selection", `--title=${dialogTitle}`];
    if (mode === "folder") zArgs.push("--directory");
    if (mode === "files") zArgs.push("--multiple", "--separator=\n");
    if (existsSync(validInitDir)) zArgs.push(`--filename=${validInitDir.replace(/\/+$/, "")}/`);
    if (mode !== "folder" && zFilterMap[filterKey]) zArgs.push(`--file-filter=${zFilterMap[filterKey]}`);
    const res = await runDialogProcess("zenity", zArgs, { timeout: 180000 });
    if (res.status === 0 && res.stdout && res.stdout.trim()) {
      chosenPaths = res.stdout.trim().split("\n").map((s) => s.trim()).filter(Boolean);
    } else {
      canceled = true;
    }
  }

  if (canceled || chosenPaths.length === 0) {
    return {
      canceled: true,
      mode,
      path: null,
      paths: [],
      inspected: null
    };
  }

  const resolvedPaths = chosenPaths.map(resolveWorkspacePath);
  for (const rp of resolvedPaths) {
    assertReadablePath(rp);
  }
  const primary = resolvedPaths[0];
  const inspected = mode === "folder"
    ? { path: primary, name: basename(primary), isDirectory: true, size: 0 }
    : inspectLocalDocumentFile(primary);

  let secondPdf = resolvedPaths[1] || null;
  if (!secondPdf && inspected && !inspected.isDirectory && inspected.siblingSiPdfPath) {
    secondPdf = inspected.siblingSiPdfPath;
  }

  return {
    canceled: false,
    mode,
    path: primary,
    paths: resolvedPaths,
    inspected,
    siblingPdfPath: inspected?.siblingPdfPath || null,
    siblingPptxPath: inspected?.siblingPptxPath || null,
    siblingSiPdfPath: secondPdf || null
  };
}

function resolveZoteroRedirectLocation(locationHeader) {
  if (!locationHeader || typeof locationHeader !== "string") return null;
  const trimmed = locationHeader.trim();
  if (!trimmed.toLowerCase().startsWith("file://")) return null;
  try {
    const filePath = fileURLToPath(trimmed);
    if (filePath && existsSync(filePath)) return resolve(filePath);
  } catch {}
  return null;
}

async function listZoteroPdfItems(input = {}) {
  const { settings } = getEffectiveConfig();
  const baseUrl = (settings.zoteroUrl || "http://127.0.0.1:23119").replace(/\/+$/, "");
  const colKey = input?.collectionKey && /^[23456789A-Z]{8}$/.test(String(input.collectionKey).trim())
    ? String(input.collectionKey).trim()
    : "";
  const query = input?.query ? String(input.query).trim() : "";
  const limit = Math.min(Math.max(Number(input?.limit) || 20, 1), 50);
  const onlyWithPdf = input?.onlyWithPdf !== false;

  let zoteroOnline = false;
  try {
    const ping = await fetch(`${baseUrl}/api/`, {
      headers: { "Zotero-Allowed-Request": "1" },
      signal: AbortSignal.timeout(1500)
    });
    zoteroOnline = ping.ok && Boolean(ping.headers.get("zotero-server-id") || ping.headers.get("zotero-api-version"));
  } catch {
    zoteroOnline = false;
  }
  if (!zoteroOnline) {
    return {
      zoteroOnline: false,
      collections: [],
      items: [],
      message: "未检测到本机 Zotero 桌面端在线（请确认 Zotero 已启动且开启本地通信）。"
    };
  }

  const { colMap, collections } = await fetchZoteroCollectionsMap(baseUrl);
  const endpoint = colKey
    ? `${baseUrl}/api/users/0/collections/${colKey}/items/top`
    : `${baseUrl}/api/users/0/items/top`;
  const params = new URLSearchParams({
    limit: String(Math.min(limit * 2, 60)),
    sort: "dateModified",
    direction: "desc"
  });
  if (query) {
    params.set("q", query);
    params.set("qmode", "everything");
  }

  const listResp = await fetch(`${endpoint}?${params.toString()}`, {
    headers: { "Zotero-Allowed-Request": "1" },
    signal: AbortSignal.timeout(4000)
  });
  if (!listResp.ok) {
    throw new Error(`读取 Zotero 条目列表失败 (HTTP ${listResp.status})`);
  }
  const rawItems = await listResp.json();
  const topPapers = (Array.isArray(rawItems) ? rawItems : []).filter((it) => {
    const d = it?.data || {};
    return !d.deleted && !["attachment", "note", "annotation"].includes(d.itemType);
  });

  const inspectItem = async (item) => {
    const data = item?.data || {};
    const itemKey = item.key;
    if (!itemKey || !/^[A-Z0-9]{8}$/.test(itemKey)) return null;

    let children = [];
    try {
      const childResp = await fetch(`${baseUrl}/api/users/0/items/${itemKey}/children?limit=25`, {
        headers: { "Zotero-Allowed-Request": "1" },
        signal: AbortSignal.timeout(2000)
      });
      if (childResp.ok) {
        const rawChildren = await childResp.json();
        if (Array.isArray(rawChildren)) children = rawChildren;
      }
    } catch {}

    const pdfAttachments = await Promise.all(
      children.map(async (child) => {
        const cd = child?.data || {};
        if (cd.deleted || cd.itemType !== "attachment") return null;
        const isPdf =
          String(cd.contentType || "").toLowerCase() === "application/pdf" ||
          String(cd.filename || cd.title || "").toLowerCase().endsWith(".pdf");
        if (!isPdf || !child.key) return null;

        let localPath = null;
        if (typeof cd.path === "string" && isAbsolutePath(cd.path) && existsSync(cd.path)) {
          localPath = resolve(cd.path);
        } else {
          try {
            const fileResp = await fetch(`${baseUrl}/api/users/0/items/${child.key}/file`, {
              method: "GET",
              headers: { "Zotero-Allowed-Request": "1" },
              redirect: "manual",
              signal: AbortSignal.timeout(1500)
            });
            if (fileResp.status === 302 || fileResp.status === 301) {
              localPath = resolveZoteroRedirectLocation(fileResp.headers.get("location"));
            }
          } catch {}
        }

        const labelName = cd.filename || cd.title || `${child.key}.pdf`;
        const isSi = isSupplementalFilename(labelName) || isSupplementalFilename(cd.title || "");
        return {
          attachmentKey: child.key,
          title: cd.title || labelName,
          filename: labelName,
          localPath,
          role: isSi ? "si" : "main"
        };
      })
    ).then((arr) => arr.filter(Boolean));

    const readyPdfs = pdfAttachments.filter((a) => a.localPath && existsSync(a.localPath));
    if (onlyWithPdf && readyPdfs.length === 0) return null;

    const mainAtt = readyPdfs.find((a) => a.role === "main") || null;
    const siAtt =
      readyPdfs.find((a) => a !== mainAtt && a.role === "si") ||
      (mainAtt && readyPdfs.length > 1 ? readyPdfs.find((a) => a !== mainAtt) : null);

    const authors = [];
    for (const c of data.creators || []) {
      if ((c.creatorType || "author") !== "author") continue;
      const full = c.name || [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
      if (full) authors.push(full);
    }
    const yearMatch = String(data.date || "").match(/\b(19|20)\d{2}\b/);
    const year = yearMatch ? Number(yearMatch[0]) : null;
    const doi = data.DOI ? normalizeDoi(data.DOI) : "";
    const colNames = (data.collections || []).map((ck) => colMap.get(ck) || ck).filter(Boolean);
    const tags = (data.tags || []).map((t) => t?.tag).filter(Boolean);

    const metadata = {
      title: data.title || "",
      authors,
      date: data.date || (year ? String(year) : ""),
      year,
      publication_title: data.publicationTitle || "",
      volume: data.volume ? String(data.volume) : "",
      issue: data.issue ? String(data.issue) : "",
      pages: data.pages ? String(data.pages) : "",
      doi,
      abstract: data.abstractNote || "",
      url: data.url || (doi ? `https://doi.org/${doi}` : ""),
      zotero_item_uri: `zotero://select/library/items/${itemKey}`
    };

    return {
      itemKey,
      title: data.title || `Zotero Item ${itemKey}`,
      itemType: data.itemType || "journalArticle",
      authors,
      firstAuthor: authors[0] || "",
      year,
      date: data.date || "",
      journal: data.publicationTitle || "",
      doi,
      collections: colNames,
      tags,
      selectUri: `zotero://select/library/items/${itemKey}`,
      mainPdfPath: mainAtt?.localPath || null,
      siPdfPath: siAtt?.localPath || null,
      attachments: pdfAttachments,
      suggestedFolderName: formatZoteroBasenameJs(metadata, data.title || itemKey),
      metadata,
      rawZoteroItem: item
    };
  };

  const slots = new Array(topPapers.length).fill(null);
  let cursor = 0;
  const workerCount = Math.min(8, topPapers.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= topPapers.length) break;
        slots[idx] = await inspectItem(topPapers[idx]);
      }
    })
  );
  const results = slots.filter(Boolean).slice(0, limit);

  return {
    zoteroOnline: true,
    collections,
    items: results
  };
}

export { formatZoteroBasenameJs, inspectLocalDocumentFile, listZoteroPdfItems, pickSystemPath, sanitizeDoc2mdTitle };
