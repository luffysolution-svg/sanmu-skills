import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolveRuntimePaths, resolveConfigEnvironment, resolvePythonRuntime, resolvePipIndexCandidates, resolveNpmRegistryCandidates, ensureRuntime, runProcess } from "../../scripts/runtime.mjs";
const root = new URL("../../", import.meta.url);
const cli = new URL("../../scripts/sanmu.mjs", import.meta.url);
const temp = t => { const dir = mkdtempSync(join(tmpdir(), "sanmu-runtime-")); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };

test("runtime paths ignore unresolved host placeholders and preserve explicit Unicode paths", t => {
  const dir = temp(t);
  const paths = resolveRuntimePaths({ SANMU_DATA_DIR: join(dir, "数据 space"), SANMU_PLUGIN_ROOT: "${PLUGIN_ROOT}", SANMU_WORKSPACE_ROOT: dir }, dir);
  assert.equal(paths.pluginRoot, dir);
  assert.equal(paths.dataDir, join(dir, "数据 space"));
  assert.equal(paths.workspaceRoot, dir);
});

test("panel credentials override user config and environment without leaking unrelated properties", t => {
  const dir = temp(t);
  writeFileSync(join(dir, "config.json"), JSON.stringify({ exaApiKey: "panel-test-key", mineruApiToken: "ocr-test", unexpected: "do not export" }));
  const env = resolveConfigEnvironment({ dataDir: dir, env: { EXA_API_KEY: "env-test", USER_CONFIG_EXA_API_KEY: "user-test", KEEP: "keep" } });
  assert.equal(env.EXA_API_KEY, "panel-test-key");
  assert.equal(env.MINERU_API_TOKEN, "ocr-test");
  assert.equal(env.unexpected, undefined);
  assert.equal(env.KEEP, "keep");
});

test("an explicitly invalid interpreter cannot fall back to the system Python", t => {
  const dir = temp(t);
  const runtime = resolvePythonRuntime({ dataDir: dir, env: { ...process.env, SANMU_PYTHON: join(dir, "missing python.exe") } });
  assert.equal(runtime.supported, false);
  assert.match(runtime.error, /SANMU_PYTHON/);
});

test("managed interpreter environment is idempotent without caching caller-specific paths", t => {
  const dir = temp(t);
  const bin = join(dir, "python", process.platform === "win32" ? "Scripts" : "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, process.platform === "win32" ? "python.exe" : "python"), "");
  const probe = () => ({ status: 0, stdout: "3.12.0" });
  const env = { PATH: join(dir, "host-bin"), NODE_PATH: join(dir, "host-modules") };
  const first = resolvePythonRuntime({ env, dataDir: dir, probe });
  const second = resolvePythonRuntime({ env: first.env, dataDir: dir, probe });
  assert.equal(first.managed, true);
  assert.deepEqual(second.env.PATH.split(delimiter), [bin, env.PATH]);
  assert.equal(second.env.NODE_PATH, first.env.NODE_PATH);
});

test("automatic setup can be disabled without writing a runtime", async t => {
  const dir = temp(t);
  await assert.rejects(ensureRuntime({ dataDir: dir, env: { ...process.env, SANMU_NO_AUTO_SETUP: "1" } }), /automatic setup is disabled/);
  assert.equal(existsSync(join(dir, "python")), false);
  assert.equal(existsSync(join(dir, "runtime-ready.json")), false);
});

test("subprocess argv preserves Unicode, quotes, and shell metacharacters", async () => {
  const args = ["中文 space", 'quote"inside', "$(never-execute)", "`literal`", "a;b"];
  const result = await runProcess(process.execPath, ["-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))", ...args]);
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), args);
});

test("setup failure leaves no ready marker and releases its lock", async t => {
  const dir = temp(t);
  await assert.rejects(ensureRuntime({ dataDir: dir, env: process.env, python: false, katex: true, explicit: true,
    npmRuntime: { cmd: "fake-npm", prefixArgs: [] }, runner: async () => ({ code: 17 }), log() {} }), /exit 17/);
  assert.equal(existsSync(join(dir, "runtime-ready.json")), false);
  assert.equal(existsSync(join(dir, ".setup.lock")), false);
});

test("a live setup lock is never forcibly stolen", async t => {
  const dir = temp(t);
  mkdirSync(join(dir, ".setup.lock"));
  const token = `${process.pid}-test-live.json`;
  const { hostname } = await import("node:os");
  writeFileSync(join(dir, ".setup.lock", token), JSON.stringify({ pid: process.pid, host: hostname(), token }));
  await assert.rejects(ensureRuntime({ dataDir: dir, env: process.env, python: false, katex: true, explicit: true, lockTimeoutMs: 50, lockPollMs: 10, log() {} }), /never forcibly removed/);
  assert.equal(existsSync(join(dir, ".setup.lock", token)), true);
});

test("CLI help and all script help work without setting up dependencies", t => {
  const dir = temp(t);
  for (const args of [["--help"], ["search", "--help"], ["fetch-pdf", "--help"], ["reader", "evidence", "--help"], ["doc2md", "build-research-document", "--help"]]) {
    const result = spawnSync(process.execPath, [fileURLToPath(cli), ...args], { encoding: "utf8", env: { ...process.env, SANMU_DATA_DIR: dir, SANMU_NO_AUTO_SETUP: "1" } });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(existsSync(join(dir, "python")), false);
});

test("runtime mirror candidates honor explicit env overrides and fallback order", () => {
  assert.deepEqual(resolvePipIndexCandidates({}), [
    null,
    "https://pypi.tuna.tsinghua.edu.cn/simple",
    "https://mirrors.aliyun.com/pypi/simple/",
  ]);
  assert.deepEqual(resolveNpmRegistryCandidates({}), [
    null,
    "https://registry.npmmirror.com",
  ]);
  assert.deepEqual(resolvePipIndexCandidates({ SANMU_PIP_INDEX_URL: "https://mirror.example.edu/simple/" }), [
    "https://mirror.example.edu/simple/",
  ]);
  assert.deepEqual(resolveNpmRegistryCandidates({ SANMU_NPM_REGISTRY: "https://npm.example.org/" }), [
    "https://npm.example.org/",
  ]);
  assert.deepEqual(resolvePipIndexCandidates({ SANMU_DISABLE_MIRROR_FALLBACK: "1" }), [null]);
  assert.deepEqual(resolveNpmRegistryCandidates({ SANMU_DISABLE_MIRROR_FALLBACK: "1" }), [null]);
});

test("KaTeX setup falls back to npmmirror after primary registry failure", async t => {
  const dir = temp(t);
  const calls = [];
  let installed = false;
  const probe = (cmd, args) => {
    if (cmd === process.execPath && args[0] === "-e") {
      if (!installed) return { status: 1, stdout: "" };
      return { status: 0, stdout: JSON.stringify({ version: "0.19.3", path: join(dir, "doc2md-node", "node_modules", "katex", "dist", "katex.js") }) };
    }
    return { status: 0, stdout: JSON.stringify({ version: "3.13.0", executable: "python" }) };
  };
  const runner = async (cmd, args) => {
    calls.push({ cmd, args });
    if (calls.length === 1) return { code: 1 };
    installed = true;
    return { code: 0 };
  };
  const runtime = await ensureRuntime({
    dataDir: dir,
    env: {},
    python: false,
    katex: true,
    explicit: true,
    npmRuntime: { cmd: "fake-npm", prefixArgs: [] },
    probe,
    runner,
    log() {},
  });
  assert.equal(runtime.katexReady, true);
  assert.equal(calls.length, 2);
  assert.ok(!calls[0].args.includes("--registry"));
  assert.ok(calls[0].args.includes("--fetch-timeout=20000"));
  const regIdx = calls[1].args.indexOf("--registry");
  assert.ok(regIdx > 0);
  assert.equal(calls[1].args[regIdx + 1], "https://registry.npmmirror.com");
});

test("explicit SANMU_NPM_REGISTRY skips fallback mirrors on failure", async t => {
  const dir = temp(t);
  const calls = [];
  await assert.rejects(
    ensureRuntime({
      dataDir: dir,
      env: { SANMU_NPM_REGISTRY: "https://internal.npm.local/" },
      python: false,
      katex: true,
      explicit: true,
      npmRuntime: { cmd: "fake-npm", prefixArgs: [] },
      runner: async (cmd, args) => {
        calls.push({ cmd, args });
        return { code: 19 };
      },
      log() {},
    }),
    /exit 19/,
  );
  assert.equal(calls.length, 1);
  const regIdx = calls[0].args.indexOf("--registry");
  assert.equal(calls[0].args[regIdx + 1], "https://internal.npm.local/");
});

test("pip setup falls back to Tsinghua and Aliyun mirrors on primary failure", async t => {
  const dir = temp(t);
  const calls = [];
  let pipInstalled = false;
  let venvCreated = false;
  const probe = (cmd, args) => {
    if (args.includes("pip") && args.includes("--version")) return { status: 0, stdout: "pip 25.0" };
    if (args.includes("-c") && args.some(a => String(a).includes("importlib.metadata"))) {
      return { status: 0, stdout: JSON.stringify({ isolated: venvCreated, dependencies: {}, ok: pipInstalled }) };
    }
    return { status: 0, stdout: JSON.stringify({ version: "3.13.0", executable: cmd }) };
  };
  const runner = async (cmd, args) => {
    calls.push({ cmd, args });
    if (args.includes("venv")) { venvCreated = true; return { code: 0 }; }
    if (args.includes("install")) {
      const idx = args.indexOf("-i");
      if (idx === -1) return { code: 1 };
      if (args[idx + 1] === "https://pypi.tuna.tsinghua.edu.cn/simple") return { code: 1 };
      pipInstalled = true;
      return { code: 0 };
    }
    return { code: 0 };
  };
  const runtime = await ensureRuntime({
    dataDir: dir,
    env: {},
    python: true,
    katex: false,
    explicit: true,
    probe,
    runner,
    log() {},
  });
  assert.equal(runtime.pythonReady, true);
  const pipCalls = calls.filter(c => c.args.includes("install"));
  assert.equal(pipCalls.length, 3);
  assert.ok(!pipCalls[0].args.includes("-i"));
  assert.equal(pipCalls[1].args[pipCalls[1].args.indexOf("-i") + 1], "https://pypi.tuna.tsinghua.edu.cn/simple");
  assert.equal(pipCalls[2].args[pipCalls[2].args.indexOf("-i") + 1], "https://mirrors.aliyun.com/pypi/simple/");
});
