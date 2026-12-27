import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter as pathDelimiter, join, resolve } from "node:path";
import { CONFIG_PATH, DOC2MD_JOBS_DIR, EASYSCHOLAR_CACHE_PATH, OFFICIAL_ZOTERO_KEYS_PATH, RUNS_DIR, ZOTERO_KEYS_PATH, readUserConfigFromEnv, requestScope, resolveDoc2mdScriptsDir, resolveEnvPath, resolveKatexNodeModules, resolvePythonRuntime, workspaceRoot } from "./runtime-context.mjs";
import { readJsonSafe, readStoredObject, resolveOutputDir, withFileLockSync, writeJsonSafe } from "./storage.mjs";
import { API_PORTAL_URLS, CHANNELS, CHANNEL_BY_FIELD, DEFAULT_SETTINGS, SECRET_ENV_NAMES, cleanSecretInput, maskCredentialValue } from "../shared/contracts.mjs";

// Host data directories differ. Only non-secret appearance preferences cross hosts.
function appearancePath() {
  const root = resolve(workspaceRoot());
  const id = createHash("sha256").update(process.platform === "win32" ? root.toLowerCase() : root).digest("hex");
  return join(process.env.SANMU_PREFERENCES_DIR || join(homedir(), ".sanmu", "appearance"), id + ".json");
}

function loadPanelConfig() {
  // Defaults are applied after inheritance so an absent panel setting does not hide userConfig.
  return readStoredObject(CONFIG_PATH);
}


function savePanelConfig(patch) {
  if (patch?.uiPalette !== undefined || patch?.uiLanguage !== undefined) {
    const path = appearancePath();
    withFileLockSync(path, () => {
      const current = readStoredObject(path);
      writeJsonSafe(path, { uiPalette: patch.uiPalette ?? current.uiPalette, uiLanguage: patch.uiLanguage ?? current.uiLanguage });
    });
    patch = { ...patch };
    delete patch.uiPalette;
    delete patch.uiLanguage;
    if (!Object.keys(patch).length) return loadPanelConfig();
  }
  return withFileLockSync(CONFIG_PATH, () => {
    const current = loadPanelConfig();
    const next = { ...current };
    for (const [k, v] of Object.entries(patch || {})) {
      if (k === "clearKeys" || v === undefined || v === null) continue;
      if (typeof v === "string") {
        const channel = CHANNEL_BY_FIELD.get(k);
        if (channel && !channel.email) {
          const cleaned = cleanSecretInput(v, channel.stripSpaces);
          if (cleaned) {
            next[k] = cleaned;
            if (k === channel.fields[0]) {
              for (const alias of channel.fields.slice(1)) delete next[alias];
            }
          }
        } else if (v.trim() !== "" || channel?.email) {
          next[k] = v.trim();
        }
      } else {
        next[k] = v;
      }
    }
    if (Array.isArray(patch?.clearKeys)) {
      for (const k of patch.clearKeys) {
        for (const field of CHANNEL_BY_FIELD.get(k).fields) {
          if (field in next) next[field] = "";
        }
      }
    }
    writeJsonSafe(CONFIG_PATH, next, { backup: true });
    return next;
  });
}

function redactSecrets(value) {
  const cfg = readJsonSafe(CONFIG_PATH, {}) || {};
  const secrets = new Set();
  for (const [key, channel] of CHANNEL_BY_FIELD) {
    if (!channel.email && typeof cfg[key] === "string" && cfg[key].trim()) {
      secrets.add(cfg[key].trim());
      secrets.add(cfg[key].replace(/\s+/g, "").trim());
    }
  }
  for (const [key, val] of Object.entries(process.env)) {
    if (!val || typeof val !== "string" || val.startsWith("${")) continue;
    const trimmed = val.trim();
    if (!trimmed) continue;
    if (SECRET_ENV_NAMES.has(key)) {
      secrets.add(trimmed);
      secrets.add(trimmed.replace(/\s+/g, ""));
    } else if (
      /(?:API_KEY|TOKEN|SECRET|SECRET_KEY|PASSWORD)$/i.test(key) &&
      trimmed.length >= 6 &&
      !/^(?:true|false|null|none|undefined|\d+)$/i.test(trimmed)
    ) {
      secrets.add(trimmed);
      secrets.add(trimmed.replace(/\s+/g, ""));
    }
  }
  for (const keyFile of [ZOTERO_KEYS_PATH, OFFICIAL_ZOTERO_KEYS_PATH]) {
    for (const key of Object.values(readJsonSafe(keyFile, {}) || {})) {
      if (typeof key === "string" && key) secrets.add(key);
    }
  }
  const ordered = [...secrets].filter(Boolean).sort((a, b) => b.length - a.length);
  const visit = (item) => {
    if (typeof item === "string") {
      for (const secret of ordered) item = item.split(secret).join("[REDACTED]");
      return item.replace(/([?&](?:api[_-]?key|secret[_-]?key|key|token|access_token|secret|password)=)[^&#\s"<>]+/gi, "$1[REDACTED]");
    }
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, val]) => [key, visit(val)]));
    return item;
  };
  return visit(value);
}

function validateZoteroUrl(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) {
    throw new Error("Zotero 地址必须为本机 localhost、127.0.0.1 或 [::1] 的 HTTP(S) 服务地址。");
  }
  return url.origin;
}


function ensureSaveDir(customDir, fallback = "resolvedExportDir") {
  const destDir = customDir ? resolveOutputDir(String(customDir).trim()) : getEffectiveConfig().settings[fallback];
  mkdirSync(destDir, { recursive: true });
  return destDir;
}

function resolveCredential(panelVal, userConfigEnvName, sysEnvNames) {
  if (panelVal && String(panelVal).trim() && !/\$\{[^}]+\}/.test(String(panelVal))) {
    return { value: String(panelVal).trim(), source: "panel" };
  }
  const ucVal = readUserConfigFromEnv(userConfigEnvName);
  if (ucVal) {
    return { value: ucVal, source: "userConfig" };
  }
  for (const name of sysEnvNames) {
    const sysVal = resolveEnvPath(process.env[name]);
    if (sysVal) {
      return { value: sysVal, source: "systemEnv" };
    }
  }
  return { value: "", source: "none" };
}

function applyChannelConfig(cfg, childEnv) {
  const status = {};
  for (const { key, fields, env, email, stripSpaces, portal } of CHANNELS) {
    const panelValue = fields.map(field => cfg[field]).find(Boolean);
    let { value, source } = resolveCredential(panelValue, `USER_CONFIG_${env[0]}`, env);
    if (key === "sciverse_api_key" && !value && resolveEnvPath(process.env.SANMU_DISABLE_SCIVERSE_CRED_FILE) !== "1") {
      const token = readJsonSafe(join(homedir(), ".sciverse", "credentials.json"), null)?.token;
      if (typeof token === "string" && token.trim()) {
        value = token.trim();
        source = "systemEnv";
      }
    }
    if (stripSpaces) value = value.replace(/\s+/g, "");
    if (value) {
      for (const name of env) {
        // Preserve provider-specific system mail addresses unless explicitly overridden.
        if (email && source === "systemEnv" && name !== env[0] && childEnv[name]) continue;
        childEnv[name] = value;
      }
    }
    status[key] = { configured: Boolean(value), source, masked: maskCredentialValue(value, email), portalUrl: portal };
  }
  const proxy = status.ai4scholar_api_key;
  const s2 = status.semantic_scholar_api_key;
  if (!s2.configured && proxy.configured) {
    childEnv.AI4SCHOLAR_S2_PROXY = "1";
    s2.configured = true;
    s2.source = `ai4scholar (${proxy.source})`;
    s2.masked = proxy.masked;
  }
  return status;
}

function defaultSubdirForWorkspace(kind) {
  const legacyInbox = join(workspaceRoot(), "00-收件箱-待整理");
  if (existsSync(legacyInbox)) {
    return kind === "doc2md" ? "00-收件箱-待整理/文献解析" : "00-收件箱-待整理/文献检索";
  }
  return kind === "doc2md" ? DEFAULT_SETTINGS.doc2mdSubdir : DEFAULT_SETTINGS.exportSubdir;
}

function detectSanitizedProxyStatus(env) {
  for (const key of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"]) {
    const raw = resolveEnvPath(env?.[key]);
    if (!raw) continue;
    try {
      const parsed = new URL(raw.includes("://") ? raw : `http://${raw}`);
      return { configured: true, source: `${parsed.protocol}//${parsed.host} (${key})` };
    } catch {
      return { configured: true, source: `${key} (custom)` };
    }
  }
  return { configured: false, source: "direct" };
}

function getEffectiveConfig() {
  const cfg = loadPanelConfig();
  const appearance = readJsonSafe(appearancePath(), {}) || {};
  let zoteroUrl = "http://127.0.0.1:23119";
  try {
    zoteroUrl = validateZoteroUrl(
      resolveCredential(cfg.zoteroUrl, "USER_CONFIG_ZOTERO_URL", []).value || "http://127.0.0.1:23119"
    );
  } catch {
    zoteroUrl = "http://127.0.0.1:23119";
  }
  const exportSubdir = resolveCredential(cfg.exportSubdir, "USER_CONFIG_EXPORT_SUBDIR", []).value || defaultSubdirForWorkspace("export");
  const doc2mdSubdir = resolveCredential(cfg.doc2mdSubdir, "USER_CONFIG_DOC2MD_SUBDIR", []).value || defaultSubdirForWorkspace("doc2md");
  const doc2mdScriptsDir = resolveDoc2mdScriptsDir();
  const katexInfo = resolveKatexNodeModules(doc2mdScriptsDir);

  const childEnv = {
    ...(requestScope.getStore()?.runtime?.env ?? process.env),
    SANMU_WORKSPACE_ROOT: workspaceRoot(),
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    EASYSCHOLAR_CACHE_PATH
  };
  if (katexInfo.nodeModulesDir) {
    const inherited = (childEnv.NODE_PATH || "").split(pathDelimiter).filter(Boolean);
    childEnv.NODE_PATH = [...new Set([katexInfo.nodeModulesDir, ...inherited])].join(pathDelimiter);
  }
  const channels = applyChannelConfig(cfg, childEnv);
  const pyRt = resolvePythonRuntime();
  const networkProxy = detectSanitizedProxyStatus(childEnv);

  return {
    childEnv,
    status: {
      python_runtime: { configured: pyRt.supported, source: pyRt.version ? `Python ${pyRt.version}` : "missing" },
      ...channels,
      katex_validator: { configured: Boolean(katexInfo.nodeModulesDir), source: katexInfo.nodeModulesDir ? "local" : "missing" },
      europepmc_public_access: { configured: true, source: "public" },
      network_proxy: networkProxy
    },
    settings: {
      uiPalette: ["warm-paper", "graphite", "slate", "pine"].includes(appearance.uiPalette) ? appearance.uiPalette : null,
      uiLanguage: appearance.uiLanguage === "en" ? "en" : "zh",
      politeEmail: cfg.politeEmail || "",
      politeEmailConfigured: channels.polite_email.configured,
      politeEmailSource: channels.polite_email.source,
      apiPortalUrls: API_PORTAL_URLS,
      zoteroUrl,
      exportSubdir,
      resolvedExportDir: resolveOutputDir(exportSubdir),
      doc2mdSubdir,
      resolvedDoc2mdDir: resolveOutputDir(doc2mdSubdir),
      defaultSources: cfg.defaultSources || ["openalex", "semantic-scholar", "crossref"],
      defaultLimit: cfg.defaultLimit || 10,
      runsDir: RUNS_DIR,
      doc2mdJobsDir: DOC2MD_JOBS_DIR,
      workspaceRoot: workspaceRoot()
    }
  };
}

export { ensureSaveDir, getEffectiveConfig, redactSecrets, savePanelConfig, validateZoteroUrl };
