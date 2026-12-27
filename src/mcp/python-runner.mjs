import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, join } from "node:path";
import { getEffectiveConfig, redactSecrets } from "./config.mjs";
import { PAPER_SEARCH_PY, PLUGIN_ROOT, resolvePythonRuntime } from "./runtime-context.mjs";
import { isProcessAlive, readJsonSafe, withFileLockSync, writeJsonSafe } from "./storage.mjs";
import { ERROR_CODES, SanmuError } from "../shared/errors.mjs";

function killChildTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32" && Number.isInteger(child.pid)) {
      const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true
      });
      killer.on("error", () => {});
    }
  } catch {}
  try {
    child.kill();
  } catch {}
}

function runPython(scriptPath, args, timeoutMs = 180000, options = {}) {
  const signal = options?.signal || null;
  if (signal?.aborted) {
    return Promise.resolve({
      exitCode: 130,
      stdout: "",
      stderr: "操作已手动取消。",
      parsed: { status: "failed", error: { kind: "canceled", message: "操作已手动取消。" } },
      canceled: true
    });
  }
  const { childEnv } = getEffectiveConfig();
  const pyRt = resolvePythonRuntime();
  if (!pyRt.supported) {
    return Promise.resolve({
      exitCode: 3,
      stdout: "",
      stderr: "未检测到 Python 3.10+ 运行环境，请先在本机安装 Python 3.10 或更高版本。",
      parsed: {
        status: "failed",
        error: {
          kind: "python_missing",
          message: "未检测到 Python 3.10+ 运行环境，请先在本机安装 Python 3.10 或更高版本。"
        }
      }
    });
  }
  return new Promise((resolvePromise) => {
    const child = spawn(pyRt.cmd, [...pyRt.prefixArgs, scriptPath, ...args], {
      cwd: PLUGIN_ROOT,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let canceled = false;
    const onAbort = () => {
      canceled = true;
      killChildTree(child);
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killChildTree(child);
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      cleanup();
      resolvePromise({
        exitCode: canceled ? 130 : 3,
        stdout: "",
        stderr: canceled ? "操作已手动取消。" : err.message,
        parsed: {
          status: "failed",
          error: { kind: canceled ? "canceled" : "spawn", message: canceled ? "操作已手动取消。" : err.message }
        },
        canceled
      });
    });
    child.on("close", (code) => {
      cleanup();
      let parsed = null;
      const trimmed = stdout.trim();
      if (trimmed) {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = { rawText: trimmed };
        }
      }
      resolvePromise(redactSecrets({
        exitCode: canceled ? 130 : timedOut ? 124 : code ?? 3,
        stdout: trimmed,
        stderr: canceled
          ? "操作已手动取消。"
          : timedOut
            ? "Python 操作已超时，结果可能不完整，请重试。"
            : stderr.trim(),
        parsed: canceled
          ? { status: "failed", error: { kind: "canceled", message: "操作已手动取消。" } }
          : timedOut
            ? { status: "failed", error: { kind: "timeout", message: "Python 操作已超时，结果可能不完整，请重试。" } }
            : parsed,
        timedOut,
        canceled
      }));
    });
  });
}

function pythonFailure(pyRes, fallback) {
  const detail = pyRes.parsed?.error;
  return typeof detail === "string" ? detail : detail?.message || pyRes.stderr || fallback;
}

async function runSearchBundle(args, outDir, fallback, { ranks = false, timeoutMs } = {}) {
  const withRanks = ranks && getEffectiveConfig().status.easyscholar_secret_key.configured;
  const pyRes = await runPython(PAPER_SEARCH_PY, withRanks ? [...args, "--with-ranks"] : args, timeoutMs);
  const run = readJsonSafe(join(outDir, "run.json"), null);
  if (!run || ![0, 1].includes(pyRes.exitCode) || pyRes.parsed?.status === "failed" || run.status === "failed") {
    const sourceErrors = Object.entries(run?.source_status || {}).filter(([, item]) => item?.status === "error")
      .map(([name, item]) => `${name}: ${typeof item.error === "string" ? item.error : item.error?.message || "failed"}`).join("; ");
    const error = new Error(pythonFailure(pyRes, sourceErrors || fallback));
    error.runId = basename(outDir);
    error.exitCode = pyRes.exitCode;
    throw error;
  }
  return run;
}

function runFileEntry(manifest, name) {
  if (manifest?.algorithm !== "sha256" || !Array.isArray(manifest.files)) return null;
  const entries = manifest.files.filter(file => file?.path === name);
  return entries.length === 1 ? entries[0] : null;
}

function verifiedRunHash(path, entry) {
  const bytes = existsSync(path) && readFileSync(path);
  if (!entry || !bytes || entry.size !== bytes.length ||
      entry.sha256 !== createHash("sha256").update(bytes).digest("hex")) {
    throw new SanmuError(`原批次 ${basename(path)} 与哈希清单不符或清单缺失，已保留原批次。`, {
      kind: ERROR_CODES.CONFLICT
    });
  }
  return entry.sha256;
}

const TX_JOURNAL_NAME = ".tx-journal.json";

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function recoverRunTransactionUnlocked(outDir) {
  const journalPath = join(outDir, TX_JOURNAL_NAME);
  if (!existsSync(journalPath)) return { recovered: false };
  const journal = readJsonSafe(journalPath, null);
  if (!journal || typeof journal !== "object") {
    rmSync(journalPath, { force: true });
    return { recovered: true, action: "discarded_corrupt_journal" };
  }
  const localHost = hostname();
  const sameHost = !journal.host || journal.host === localHost;
  if (sameHost && Number.isInteger(journal.pid) && journal.pid !== process.pid && isProcessAlive(journal.pid)) {
    return { recovered: false, activeOwner: journal.pid };
  }
  const targetName = typeof journal.target === "string" ? basename(journal.target) : "";
  const targetPath = targetName ? join(outDir, targetName) : null;
  const manifestPath = join(outDir, "manifest.json");
  const stagedTarget = journal.stagedTarget ? join(outDir, basename(journal.stagedTarget)) : null;
  const stagedManifest = journal.stagedManifest ? join(outDir, basename(journal.stagedManifest)) : null;

  let action = "rollback";
  try {
    const currentBytes = targetPath && existsSync(targetPath) ? readFileSync(targetPath) : null;
    const currentHash = currentBytes ? sha256Hex(currentBytes) : null;
    if (currentHash && journal.nextSha256 && currentHash === journal.nextSha256 && stagedManifest && existsSync(stagedManifest)) {
      // Target file already swapped before crash: roll forward manifest atomically.
      renameSync(stagedManifest, manifestPath);
      action = "roll_forward";
    } else if (!currentBytes && stagedTarget && existsSync(stagedTarget) && stagedManifest && existsSync(stagedManifest)) {
      // Both staged files intact while target absent: complete roll forward.
      renameSync(stagedTarget, targetPath);
      renameSync(stagedManifest, manifestPath);
      action = "roll_forward";
    }
  } finally {
    if (stagedTarget && existsSync(stagedTarget)) rmSync(stagedTarget, { force: true });
    if (stagedManifest && existsSync(stagedManifest)) rmSync(stagedManifest, { force: true });
    rmSync(journalPath, { force: true });
  }
  return { recovered: true, action };
}

/** Recover any interrupted dual-file run transaction left behind by a crashed writer. */
function recoverRunTransaction(outDir) {
  const journalPath = join(outDir, TX_JOURNAL_NAME);
  if (!existsSync(journalPath)) return { recovered: false };
  return withFileLockSync(join(outDir, "manifest.json"), () => recoverRunTransactionUnlocked(outDir));
}

// Fresh export bundles may predate manifests. Existing rank targets must
// match both the source read before the network call and the current manifest.
// Dual-file writes use a WAL journal so crashes between target and manifest
// swaps roll forward or roll back cleanly on next access.
function replaceRunFile(outDir, name, data, expectedHash) {
  const path = join(outDir, name);
  const manifestPath = join(outDir, "manifest.json");
  withFileLockSync(manifestPath, () => {
    recoverRunTransactionUnlocked(outDir);
    const manifest = readJsonSafe(manifestPath, null);
    const entry = runFileEntry(manifest, name);
    if (expectedHash !== undefined && verifiedRunHash(path, entry) !== expectedHash) {
      throw new SanmuError("查询期间原批次已更新，未覆盖新数据，请重新查询。", {
        kind: ERROR_CODES.CONFLICT,
        retryable: true
      });
    }
    if (!entry) {
      writeJsonSafe(path, data);
      return;
    }
    const prevSha256 = entry.sha256;
    const nextBuf = Buffer.from(JSON.stringify(data, null, 2) + "\n", "utf8");
    const nextSha256 = sha256Hex(nextBuf);
    const nextSize = nextBuf.length;
    entry.sha256 = nextSha256;
    entry.size = nextSize;
    const nextManifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8");

    const nonce = `${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    const stagedTargetName = `${name}.${nonce}.tx-next`;
    const stagedManifestName = `manifest.json.${nonce}.tx-next`;
    const stagedTarget = join(outDir, stagedTargetName);
    const stagedManifest = join(outDir, stagedManifestName);
    const journalPath = join(outDir, TX_JOURNAL_NAME);
    let swappedTarget = false;
    try {
      writeFileSync(stagedTarget, nextBuf, { mode: 0o600, flag: "wx" });
      writeFileSync(stagedManifest, nextManifestBuf, { mode: 0o600, flag: "wx" });
      writeJsonSafe(journalPath, {
        version: 1,
        pid: process.pid,
        host: hostname(),
        target: name,
        prevSha256,
        nextSha256,
        nextSize,
        stagedTarget: stagedTargetName,
        stagedManifest: stagedManifestName,
        createdAt: new Date().toISOString()
      });
      renameSync(stagedTarget, path);
      swappedTarget = true;
      renameSync(stagedManifest, manifestPath);
      rmSync(journalPath, { force: true });
    } catch (err) {
      if (!swappedTarget) {
        if (existsSync(stagedTarget)) rmSync(stagedTarget, { force: true });
        if (existsSync(stagedManifest)) rmSync(stagedManifest, { force: true });
        if (existsSync(journalPath)) rmSync(journalPath, { force: true });
      }
      throw err;
    }
  });
}

function makeRunId(prefix) {
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const rand = Math.random().toString(36).slice(2, 6);
  const cleanPrefix = String(prefix || "run")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  return `${cleanPrefix || "run"}-${stamp}-${rand}`;
}

export { makeRunId, pythonFailure, recoverRunTransaction, replaceRunFile, runFileEntry, runPython, runSearchBundle, verifiedRunHash };
