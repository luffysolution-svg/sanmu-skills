// @top-level-await
import { AsyncLocalStorage } from "node:async_hooks";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
// Support both bundled scripts/mcp-server.mjs (parent = root) and direct src/mcp/*.mjs imports (grandparent = root).
const DEFAULT_PLUGIN_ROOT = basename(__dirname) === "mcp" ? resolve(__dirname, "..", "..") : resolve(__dirname, "..");

function resolveEnvPath(val) {
  if (!val || typeof val !== "string") return "";
  const trimmed = val.trim();
  if (!trimmed || /\$\{[^}]+\}/.test(trimmed)) return "";
  return trimmed;
}

function readUserConfigFromEnv(envName, envObj = process.env) {
  return resolveEnvPath(envObj?.[envName]);
}

function resolveHostPaths(envObj = process.env) {
  const pluginRoot =
    resolveEnvPath(envObj?.SANMU_PLUGIN_ROOT) ||
    resolveEnvPath(envObj?.CLAUDE_PLUGIN_ROOT) ||
    resolveEnvPath(envObj?.PLUGIN_ROOT) ||
    DEFAULT_PLUGIN_ROOT;
  const workspaceRoot =
    resolveEnvPath(envObj?.SANMU_WORKSPACE_ROOT) ||
    resolveEnvPath(envObj?.ZCODE_WORKSPACE_ROOT) ||
    resolveEnvPath(envObj?.ZCODE_PROJECT_DIR) ||
    resolveEnvPath(envObj?.DSH_WORKSPACE_ROOT) ||
    resolveEnvPath(envObj?.CLAUDE_PROJECT_DIR) ||
    process.cwd();
  const dshHome = resolveEnvPath(envObj?.DSH_HOME);
  const pluginData =
    resolveEnvPath(envObj?.SANMU_DATA_DIR) ||
    resolveEnvPath(envObj?.SANMU_PLUGIN_DATA) ||
    resolveEnvPath(envObj?.ZCODE_PLUGIN_DATA) ||
    resolveEnvPath(envObj?.DSH_PLUGIN_DATA) ||
    resolveEnvPath(envObj?.CLAUDE_PLUGIN_DATA) ||
    resolveEnvPath(envObj?.PLUGIN_DATA) ||
    (dshHome
      ? join(dshHome, "plugin-data", "sanmu-paper-search")
      : join(homedir(), envObj?.SANMU_HOST ? ".sanmu" : ".zcode", "plugin-data", "sanmu-paper-search"));
  return { pluginRoot, workspaceRoot, pluginData };
}

const { pluginRoot: PLUGIN_ROOT, workspaceRoot: INITIAL_WORKSPACE_ROOT, pluginData: PLUGIN_DATA } = resolveHostPaths(process.env);
// A background doc2md job retains its originating workspace after the tool returns.
const requestScope = new AsyncLocalStorage();
function workspaceRoot() {
  return requestScope.getStore()?.root ?? INITIAL_WORKSPACE_ROOT;
}

const runtimePath = join(PLUGIN_ROOT, "scripts", "runtime.mjs");
const sharedRuntime = existsSync(runtimePath) ? await import(pathToFileURL(runtimePath).href) : null;
const zoteroToolsPath = join(PLUGIN_ROOT, "scripts", "zotero-tools.mjs");
const zoteroTools = existsSync(zoteroToolsPath) ? await import(pathToFileURL(zoteroToolsPath).href) : null;

const RUNS_DIR = join(PLUGIN_DATA, "runs");
const DOC2MD_JOBS_DIR = join(PLUGIN_DATA, "doc2md-jobs");
const CONFIG_PATH = join(PLUGIN_DATA, "config.json");
const STATE_PATH = join(PLUGIN_DATA, "state.json");
const EASYSCHOLAR_CACHE_PATH = join(PLUGIN_DATA, "easyscholar-cache.json");
const ZOTERO_KEYS_PATH = join(PLUGIN_DATA, "zotero-local-keys.json");
const OFFICIAL_ZOTERO_KEYS_PATH = join(dirname(PLUGIN_DATA), "zotero@zcode-plugins-official", "local-api-keys.json");

const PANEL_HTML_PATH = [join(PLUGIN_ROOT, "assets", "panel.html"), join(PLUGIN_ROOT, "distribution", "zcode", "sanmu-paper-search", "assets", "panel.html")].find(existsSync) || join(PLUGIN_ROOT, "assets", "panel.html");
const SKILLS_ROOT = resolveEnvPath(process.env.SANMU_SKILLS_ROOT) || join(PLUGIN_ROOT, "skills");
const SEARCH_SCRIPTS = existsSync(join(SKILLS_ROOT, "sanmu-paper-search", "scripts", "paper_search.py"))
  ? join(SKILLS_ROOT, "sanmu-paper-search", "scripts") : join(PLUGIN_ROOT, "scripts");
const PAPER_SEARCH_PY = join(SEARCH_SCRIPTS, "paper_search.py");
const FETCH_PDF_PY = join(SEARCH_SCRIPTS, "fetch_pdf.py");
let browserPanel = null;

async function ensureBrowserPanel() {
  if (browserPanel && browserPanel.workspaceRoot === workspaceRoot()) return browserPanel;
  if (browserPanel) { await browserPanel.close(); browserPanel = null; }
  const panelServerPath = join(PLUGIN_ROOT, "scripts", "panel-server.mjs");
  if (!existsSync(panelServerPath)) throw new Error("浏览器工作台启动器缺失，请重新安装完整的 sanmu-skills 插件。");
  const { startPanelServer } = await import(pathToFileURL(panelServerPath).href);
  browserPanel = await startPanelServer({
    hostRoot: PLUGIN_ROOT,
    port: Number(process.env.SANMU_PANEL_PORT) || 55497,
    openBrowser: false,
    env: { ...process.env, SANMU_PLUGIN_ROOT: PLUGIN_ROOT, SANMU_DATA_DIR: PLUGIN_DATA, SANMU_WORKSPACE_ROOT: workspaceRoot() }
  });
  return browserPanel;
}

function runtimeOptions() {
  return { root: PLUGIN_ROOT, dataDir: PLUGIN_DATA, env: { ...process.env, SANMU_WORKSPACE_ROOT: workspaceRoot() } };
}

async function prepareDocumentRuntime() {
  if (!sharedRuntime) return;
  // Setup starts from the original host environment, never from a previous worker.
  const scope = requestScope.getStore();
  scope.runtime = await sharedRuntime.ensureRuntime(runtimeOptions());
  delete scope.katexInfo;
}

mkdirSync(RUNS_DIR, { recursive: true });
mkdirSync(DOC2MD_JOBS_DIR, { recursive: true });

// Source shell, workspace skill install, then user skill install. Application
// packages always prefer their own scripts and matching KaTeX installation.
function doc2mdFallbackDirs() {
  return [
    resolve(DEFAULT_PLUGIN_ROOT, "..", "..", "..", "skills", "sanmu-doc2md", "scripts"),
    join(workspaceRoot(), ".agents", "skills", "sanmu-doc2md", "scripts"),
    join(homedir(), ".agents", "skills", "sanmu-doc2md", "scripts")
  ];
}

function resolveDoc2mdScriptsDir() {
  const scope = requestScope.getStore();
  const cachedDoc2mdScriptsDir = scope?.scriptsDir;
  if (cachedDoc2mdScriptsDir && existsSync(join(cachedDoc2mdScriptsDir, "build_markdown.py"))) {
    return cachedDoc2mdScriptsDir;
  }
  const candidates = [
    join(SKILLS_ROOT, "sanmu-doc2md", "scripts"),
    resolve(PLUGIN_ROOT, "..", "..", "skills", "sanmu-doc2md", "scripts"),
    ...doc2mdFallbackDirs()
  ];
  for (const dir of candidates) {
    try {
      if (existsSync(join(dir, "build_markdown.py"))) {
        if (scope) scope.scriptsDir = dir;
        return dir;
      }
    } catch {}
  }
  return candidates[0];
}

function resolveKatexNodeModules(doc2mdScriptsDir = resolveDoc2mdScriptsDir()) {
  const scope = requestScope.getStore();
  const cachedKatexInfo = scope?.katexInfo;
  if (
    cachedKatexInfo?.nodeModulesDir &&
    existsSync(join(cachedKatexInfo.nodeModulesDir, "katex", "package.json"))
  ) {
    return cachedKatexInfo;
  }
  const candidates = [
    join(doc2mdScriptsDir, "node_modules"),
    ...doc2mdFallbackDirs().map(dir => join(dir, "node_modules")),
    join(PLUGIN_DATA, "doc2md-node", "node_modules")
  ];
  for (const nmDir of candidates) {
    try {
      if (existsSync(join(nmDir, "katex", "package.json"))) {
        const distDir = join(nmDir, "katex", "dist");
        const info = {
          nodeModulesDir: nmDir,
          katexDistDir: existsSync(distDir) ? distDir : null
        };
        if (scope) scope.katexInfo = info;
        return info;
      }
    } catch {}
  }
  return { nodeModulesDir: null, katexDistDir: null };
}


async function closeBrowserPanel() {
  if (browserPanel) {
    await browserPanel.close();
    browserPanel = null;
  }
}

let cachedPythonRuntime = null;

function resolvePythonRuntime() {
  if (sharedRuntime) return requestScope.getStore()?.runtime ?? sharedRuntime.resolvePythonRuntime(runtimeOptions());
  if (cachedPythonRuntime) return cachedPythonRuntime;
  const candidates =
    process.platform === "win32"
      ? [
          { cmd: "python", prefixArgs: [] },
          { cmd: "py", prefixArgs: ["-3"] },
          { cmd: "python3", prefixArgs: [] }
        ]
      : [
          { cmd: "python3", prefixArgs: [] },
          { cmd: "python", prefixArgs: [] }
        ];

  for (const cand of candidates) {
    try {
      const res = spawnSync(
        cand.cmd,
        [...cand.prefixArgs, "-c", "import sys; assert sys.version_info >= (3, 10); print(sys.version.split()[0])"],
        { encoding: "utf8", timeout: 5000, windowsHide: true }
      );
      if (res.status === 0 && res.stdout && res.stdout.trim()) {
        cachedPythonRuntime = {
          cmd: cand.cmd,
          prefixArgs: cand.prefixArgs,
          version: res.stdout.trim(),
          supported: true
        };
        return cachedPythonRuntime;
      }
    } catch {
      // Try next candidate
    }
  }
  return {
    cmd: "python",
    prefixArgs: [],
    version: null,
    supported: false
  };
}

export { CONFIG_PATH, DOC2MD_JOBS_DIR, EASYSCHOLAR_CACHE_PATH, FETCH_PDF_PY, INITIAL_WORKSPACE_ROOT, OFFICIAL_ZOTERO_KEYS_PATH, PANEL_HTML_PATH, PAPER_SEARCH_PY, PLUGIN_ROOT, RUNS_DIR, STATE_PATH, ZOTERO_KEYS_PATH, closeBrowserPanel, ensureBrowserPanel, prepareDocumentRuntime, readUserConfigFromEnv, requestScope, resolveDoc2mdScriptsDir, resolveEnvPath, resolveHostPaths, resolveKatexNodeModules, resolvePythonRuntime, workspaceRoot, zoteroTools };
