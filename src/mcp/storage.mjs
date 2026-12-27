import { spawn, spawnSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { CONFIG_PATH, RUNS_DIR, STATE_PATH, ZOTERO_KEYS_PATH, workspaceRoot } from "./runtime-context.mjs";
import { ERROR_CODES, SanmuError } from "../shared/errors.mjs";

function readJsonSafe(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

const WAIT_SYNC_ARRAY = typeof SharedArrayBuffer === "function" ? new Int32Array(new SharedArrayBuffer(4)) : null;

function sleepSyncMs(ms) {
  if (WAIT_SYNC_ARRAY && ms > 0) {
    try {
      Atomics.wait(WAIT_SYNC_ARRAY, 0, 0, ms);
      return;
    } catch {}
  }
  const end = Date.now() + ms;
  while (Date.now() < end) {}
}

function readLockOwner(lockPath) {
  try {
    const owner = JSON.parse(readFileSync(lockPath, "utf8"));
    return {
      pid: Number(owner?.pid) || 0,
      host: typeof owner?.host === "string" ? owner.host : "",
      time: Number(owner?.time) || 0
    };
  } catch {
    return null;
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === "EPERM");
  }
}

const fileLockDepth = new Map();
const FOREIGN_LOCK_TTL_MS = 60000;

function isLockOwnerDead(owner) {
  if (!owner) return true;
  const localHost = hostname();
  if (owner.host && owner.host !== localHost) {
    return owner.time > 0 && Date.now() - owner.time > FOREIGN_LOCK_TTL_MS;
  }
  return !isProcessAlive(owner.pid) || owner.pid === process.pid;
}

function withFileLockSync(targetFilePath, fn, timeoutMs = 5000) {
  const depth = fileLockDepth.get(targetFilePath) || 0;
  if (depth > 0) {
    fileLockDepth.set(targetFilePath, depth + 1);
    try {
      return fn();
    } finally {
      fileLockDepth.set(targetFilePath, depth);
    }
  }
  mkdirSync(dirname(targetFilePath), { recursive: true });
  const lockPath = `${targetFilePath}.lock`;
  const deadline = Date.now() + timeoutMs;
  let acquired = false;
  while (!acquired) {
    try {
      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, host: hostname(), time: Date.now() }), {
        encoding: "utf8",
        mode: 0o600,
        flag: "wx"
      });
      acquired = true;
    } catch (err) {
      if (err && err.code === "EEXIST") {
        const owner = readLockOwner(lockPath);
        // Never steal a lock from a live process: doing so silently allows two
        // writers to apply stale snapshots. Only reclaim provably dead owners
        // (or an unreadable/leftover lock owned by this same pid).
        if (isLockOwnerDead(owner)) {
          rmSync(lockPath, { force: true });
          continue;
        }
        if (Date.now() >= deadline) {
          throw new SanmuError(
            `插件状态正被进程 ${owner.pid} 写入，请稍后重试（未强行抢占锁）。`,
            { kind: ERROR_CODES.LOCK_BUSY, retryable: true }
          );
        }
        sleepSyncMs(10);
        continue;
      }
      throw err;
    }
  }
  fileLockDepth.set(targetFilePath, 1);
  try {
    return fn();
  } finally {
    fileLockDepth.delete(targetFilePath);
    try {
      rmSync(lockPath, { force: true });
    } catch {}
  }
}

function writeJsonSafe(filePath, data, { backup = false } = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  if (backup && existsSync(filePath)) {
    try {
      copyFileSync(filePath, `${filePath}.bak`);
    } catch {}
  }
  const tempPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    writeFileSync(tempPath, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    renameSync(tempPath, filePath);
  } finally {
    if (existsSync(tempPath)) rmSync(tempPath, { force: true });
  }
}

function readStoredObject(filePath) {
  if (!existsSync(filePath)) return {};
  let value;
  try {
    value = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    const hasBackup = existsSync(`${filePath}.bak`);
    throw new SanmuError(
      `无法读取插件数据 ${basename(filePath)}；已保留原文件${hasBackup ? `（同目录存在备份 ${basename(filePath)}.bak）` : ""}，请修复 JSON 后重试。`,
      { kind: ERROR_CODES.CORRUPT_DATA }
    );
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SanmuError(
      `插件数据 ${basename(filePath)} 必须为 JSON 对象；已保留原文件。`,
      { kind: ERROR_CODES.CORRUPT_DATA }
    );
  }
  return value;
}

function isAbsolutePath(p) {
  return Boolean(p && (/^[A-Za-z]:[\\/]/.test(p) || p.startsWith("/") || p.startsWith("\\\\")));
}

function isWithin(root, target) {
  const rel = relative(resolve(root), resolve(target));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !isAbsolutePath(rel));
}

function resolveRunDir(runId, mustExist = true) {
  if (typeof runId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(runId)) {
    throw new SanmuError("无效的批次 ID（只接受历史记录中的单个 ID）。", { kind: ERROR_CODES.VALIDATION_ERROR });
  }
  const target = join(RUNS_DIR, runId);
  if (mustExist && (!existsSync(target) || !statSync(target).isDirectory())) {
    throw new SanmuError(`未找到指定批次: ${runId}`, { kind: ERROR_CODES.NOT_FOUND });
  }
  if (existsSync(target) && !isWithin(realpathSync(RUNS_DIR), realpathSync(target))) {
    throw new SanmuError("批次路径越出插件历史目录。", { kind: ERROR_CODES.PERMISSION_DENIED });
  }
  return target;
}

function assertReadablePath(target) {
  const actual = existsSync(target) ? realpathSync(target) : resolve(target);
  // Protect credential stores even if their owning client is no longer installed.
  const isPrivate = [CONFIG_PATH, STATE_PATH, ZOTERO_KEYS_PATH].some(file => {
    const protectedPath = existsSync(file) ? realpathSync(file) : resolve(file);
    return relative(protectedPath, actual) === "";
  });
  if (isPrivate || basename(actual).toLowerCase() === "local-api-keys.json") {
    throw new SanmuError("插件私有配置、阅读状态与授权密钥文件不能通过文件工具读取或打开。", {
      kind: ERROR_CODES.PERMISSION_DENIED
    });
  }
}

function uniqueDestination(dir, filename, shortIdHint = "") {
  const ext = extname(filename);
  const stem = basename(filename, ext);
  let candidate = join(dir, filename);
  if (!existsSync(candidate)) return candidate;
  const cleanHint = String(shortIdHint || "")
    .replace(/^10\.\d{4,9}\//i, "")
    .replace(/[^A-Za-z0-9_-]+/g, "")
    .slice(-12);
  if (cleanHint) {
    const hinted = join(dir, `${stem}-${cleanHint}${ext}`);
    if (!existsSync(hinted)) return hinted;
  }
  for (let n = 2; existsSync(candidate); n++) candidate = join(dir, `${stem}-${n}${ext}`);
  return candidate;
}


function resolveWorkspacePath(path) {
  return isAbsolutePath(path) ? resolve(path) : resolve(workspaceRoot(), path);
}

function resolveOutputDir(path) {
  // Preserve the existing save-directory treatment of a single leading backslash.
  return resolveWorkspacePath(isAbsolutePath(path) ? path : path.replace(/^[/\\]+/, ""));
}

function makeSafeFileStem(year, title, fallbackId = "paper", doiOrKey = "") {
  const cleanTitle = String(title || fallbackId || "paper")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 76);
  const yrPrefix = year && /^\d{4}$/.test(String(year)) ? `${year}-` : "";
  const baseStem = `${yrPrefix}${cleanTitle || "paper"}`;
  if (!cleanTitle && doiOrKey) {
    const shortSuffix = String(doiOrKey).replace(/[^A-Za-z0-9_-]+/g, "").slice(-10);
    if (shortSuffix) return `${baseStem}-${shortSuffix}`;
  }
  return baseStem;
}


function fileStatSignature(filePath) {
  try {
    if (!existsSync(filePath)) return "0:0";
    const st = statSync(filePath);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return "0:0";
  }
}


function openFileInSystem(fullPath) {
  if (!existsSync(fullPath)) return false;
  try {
    if (process.platform === "win32") {
      const child = spawn("explorer.exe", [fullPath], {
        detached: true,
        stdio: "ignore",
        windowsHide: false
      });
      child.unref();
      return true;
    }
    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn(opener, [fullPath], { detached: true, stdio: "ignore" });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function revealFileInSystem(fullPath) {
  if (!existsSync(fullPath)) return false;
  try {
    const absPath = resolve(fullPath);
    if (statSync(absPath).isDirectory()) return openFileInSystem(absPath);
    if (process.platform === "win32") {
      const child = spawn("explorer.exe", [`/select,${absPath}`], {
        detached: true,
        stdio: "ignore",
        windowsHide: false
      });
      child.unref();
      return true;
    }
    if (process.platform === "darwin") {
      const child = spawn("open", ["-R", absPath], { detached: true, stdio: "ignore" });
      child.unref();
      return true;
    }
    const child = spawn("xdg-open", [dirname(absPath)], { detached: true, stdio: "ignore" });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function sniffRasterImageMime(bytes) {
  if (!bytes || bytes.length < 8) return null;
  if (bytes.readUInt32BE(0) === 0x89504e47) return "image/png";
  if (bytes.readUInt16BE(0) === 0xffd8) return "image/jpeg";
  if (bytes.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return null;
}

function readSafeImageDataUri(filePath, allowedRoots, maxBytes = 2 * 1024 * 1024) {
  try {
    if (!filePath || !existsSync(filePath)) return null;
    const realImg = realpathSync(filePath);
    const roots = (Array.isArray(allowedRoots) ? allowedRoots : [allowedRoots])
      .filter((r) => r && existsSync(r))
      .map((r) => realpathSync(r));
    if (roots.length > 0 && !roots.some((root) => isWithin(root, realImg))) return null;
    assertReadablePath(realImg);
    const st = statSync(realImg);
    if (!st.isFile() || st.size < 8 || st.size > maxBytes) return null;
    const bytes = Buffer.alloc(st.size);
    const fd = openSync(realImg, "r");
    try { readSync(fd, bytes, 0, st.size, 0); } finally { closeSync(fd); }
    const mime = sniffRasterImageMime(bytes);
    return mime ? `data:${mime};base64,${bytes.toString("base64")}` : null;
  } catch {
    return null;
  }
}

function resolveInlineMarkdownImages(markdownText, baseDir, options = {}) {
  const {
    allowedRoots = [baseDir],
    aliasMap = {},
    maxImages = 24,
    maxBytesEach = 2 * 1024 * 1024,
    maxTotalBytes = 8 * 1024 * 1024
  } = options;
  const inlineImages = {};
  if (!markdownText || !baseDir || !existsSync(baseDir)) return inlineImages;
  let totalBytes = 0;
  let count = 0;
  const seen = new Set();
  const re = /!\[[^\]\n]*\]\(([^)\n]+)\)|!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]/g;
  for (const match of String(markdownText).matchAll(re)) {
    if (count >= maxImages || totalBytes >= maxTotalBytes) break;
    const rawToken = (match[1] || match[2] || "").trim();
    if (!rawToken) continue;
    const stripped = rawToken.replace(/^<|>$/g, "").replace(/\s+"[^"]*"\s*$/, "").trim();
    if (!stripped || seen.has(stripped)) continue;
    seen.add(stripped);
    if (/^(?:https?:|data:|blob:)/i.test(stripped)) continue;

    let candidatePath = null;
    if (aliasMap && Object.prototype.hasOwnProperty.call(aliasMap, stripped)) {
      candidatePath = aliasMap[stripped];
    } else {
      let decoded = stripped;
      try { decoded = decodeURIComponent(stripped); } catch {}
      if (!/^(?:[\\/]|[a-z]+:)/i.test(decoded)) {
        const direct = resolve(baseDir, decoded);
        if (existsSync(direct)) {
          candidatePath = direct;
        } else {
          // Obsidian-style wikilink image in images/ or figures/ subfolder
          for (const sub of ["images", "figures"]) {
            const subPath = resolve(baseDir, sub, basename(decoded));
            if (existsSync(subPath)) {
              candidatePath = subPath;
              break;
            }
          }
        }
      }
    }
    if (!candidatePath) continue;
    const uri = readSafeImageDataUri(candidatePath, allowedRoots, Math.min(maxBytesEach, maxTotalBytes - totalBytes));
    if (uri) {
      inlineImages[stripped] = uri;
      totalBytes += Math.floor((uri.length * 3) / 4);
      count += 1;
    }
  }
  return inlineImages;
}

function openZoteroUriInSystem(uri) {
  if (!uri || !uri.startsWith("zotero://")) return false;
  try {
    if (process.platform === "win32") {
      const child = spawn("explorer.exe", [uri], {
        detached: true,
        stdio: "ignore",
        windowsHide: true
      });
      child.unref();
      return true;
    }
    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn(opener, [uri], { detached: true, stdio: "ignore" });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function copyTextToSystemClipboard(rawText) {
  const text = String(rawText ?? "");
  if (!text) return false;
  try {
    if (process.platform === "win32") {
      const utf16Bom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
      const res = spawnSync("clip.exe", [], {
        input: utf16Bom,
        windowsHide: true,
        timeout: 4000
      });
      if (res.status === 0) return true;
    } else if (process.platform === "darwin") {
      const res = spawnSync("pbcopy", [], {
        input: Buffer.from(text, "utf8"),
        timeout: 4000
      });
      if (res.status === 0) return true;
    } else {
      for (const [cmd, args] of [
        ["wl-copy", []],
        ["xclip", ["-selection", "clipboard"]],
        ["xsel", ["--clipboard", "--input"]]
      ]) {
        const res = spawnSync(cmd, args, {
          input: Buffer.from(text, "utf8"),
          timeout: 4000
        });
        if (res.status === 0) return true;
      }
    }
  } catch {
    // Ignore clipboard helper errors
  }
  return false;
}

export { assertReadablePath, copyTextToSystemClipboard, fileStatSignature, isAbsolutePath, isProcessAlive, isWithin, makeSafeFileStem, openFileInSystem, openZoteroUriInSystem, readJsonSafe, readSafeImageDataUri, readStoredObject, resolveInlineMarkdownImages, resolveOutputDir, resolveRunDir, resolveWorkspacePath, revealFileInSystem, sniffRasterImageMime, uniqueDestination, withFileLockSync, writeJsonSafe };
