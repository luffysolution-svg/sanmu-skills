import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { getEffectiveConfig, redactSecrets } from "./config.mjs";
import { PAPER_SEARCH_PY, PLUGIN_ROOT, resolvePythonRuntime } from "./runtime-context.mjs";
import { readJsonSafe, withFileLockSync, writeJsonSafe } from "./storage.mjs";

function runPython(scriptPath, args, timeoutMs = 180000) {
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
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolvePromise({
        exitCode: 3,
        stdout: "",
        stderr: err.message,
        parsed: { status: "failed", error: { kind: "spawn", message: err.message } }
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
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
        exitCode: timedOut ? 124 : code ?? 3,
        stdout: trimmed,
        stderr: timedOut ? "Python 操作已超时，结果可能不完整，请重试。" : stderr.trim(),
        parsed: timedOut ? { status: "failed", error: { kind: "timeout", message: "Python 操作已超时，结果可能不完整，请重试。" } } : parsed,
        timedOut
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
    throw new Error(`原批次 ${basename(path)} 与哈希清单不符或清单缺失，已保留原批次。`);
  }
  return entry.sha256;
}

// Fresh export bundles may predate manifests. Existing rank targets must
// match both the source read before the network call and the current manifest.
function replaceRunFile(outDir, name, data, expectedHash) {
  const path = join(outDir, name);
  const manifestPath = join(outDir, "manifest.json");
  withFileLockSync(manifestPath, () => {
    const manifest = readJsonSafe(manifestPath, null);
    const entry = runFileEntry(manifest, name);
    if (expectedHash !== undefined && verifiedRunHash(path, entry) !== expectedHash) {
      throw new Error("查询期间原批次已更新，未覆盖新数据，请重新查询。");
    }
    writeJsonSafe(path, data);
    if (entry) {
      const bytes = readFileSync(path);
      entry.sha256 = createHash("sha256").update(bytes).digest("hex");
      entry.size = bytes.length;
      writeJsonSafe(manifestPath, manifest);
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

export { makeRunId, pythonFailure, replaceRunFile, runFileEntry, runPython, runSearchBundle, verifiedRunHash };
