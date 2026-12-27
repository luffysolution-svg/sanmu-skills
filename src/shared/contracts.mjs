/**
 * Single source of truth for Sanmu version, service channels, credential fields,
 * paper workflow stages, and default settings shared between MCP and panel UI.
 */

export const PANEL_URI = "ui://sanmu-paper-search/panel.html";
export const SURFACE_ID = "sanmu-paper-search";
export const HTML_MIME = "text/html;profile=mcp-app";

// @browser-shared-start
export const SANMU_VERSION = "1.12.1";

export const STAGE_LABELS = {
  discovered: "待初筛",
  metadata_checked: "已读摘要",
  file_obtained: "已获PDF",
  identity_checked: "已核全文",
  read: "已精读",
  excluded: "已排除"
};

export const DEFAULT_SETTINGS = {
  zoteroUrl: "http://127.0.0.1:23119",
  exportSubdir: "sanmu-library/papers",
  doc2mdSubdir: "sanmu-library/notes",
  defaultSources: ["openalex", "semantic-scholar", "crossref"],
  defaultLimit: 10
};

// Each service owns its status key, save_config argument, aliases, env names,
// UI editor metadata, and official portal URL.
/**
 * @typedef {{id:string, key:string, field:string, fields:string[], env:string[], label:string,
 *   description:string, url:string, channel?:string, isEmail?:boolean, stripSpaces?:boolean, credential?:string}} ConfigField
 * @type {{title:string, items:ConfigField[]}[]}
 */
export const CONFIG_GROUPS = [
  {
    title: "文献检索",
    items: [
      {
        id: "SciverseKey",
        key: "sciverse_api_key",
        field: "sciverseApiKey",
        fields: ["sciverseApiKey"],
        env: ["SCIVERSE_API_KEY", "SCIVERSE_API_TOKEN"],
        label: "SciVerse",
        channel: "sciverse",
        description: "全文检索与论文结构提取",
        url: "https://sciverse.space"
      },
      {
        id: "Ai4scholarKey",
        key: "ai4scholar_api_key",
        field: "ai4scholarApiKey",
        fields: ["ai4scholarApiKey"],
        env: ["AI4SCHOLAR_API_KEY"],
        label: "AI4Scholar",
        channel: "ai4s",
        description: "学术检索、专利与科研绘图",
        url: "https://ai4scholar.net"
      },
      {
        id: "ExaKey",
        key: "exa_api_key",
        field: "exaApiKey",
        fields: ["exaApiKey"],
        env: ["EXA_API_KEY"],
        label: "Exa",
        channel: "exa",
        description: "自然语言检索",
        url: "https://dashboard.exa.ai/api-keys"
      },
      {
        id: "SerperKey",
        key: "serper_api_key",
        field: "serperApiKey",
        fields: ["serperApiKey"],
        env: ["SERPER_API_KEY"],
        label: "Serper",
        channel: "serper",
        description: "谷歌学术与专利",
        url: "https://serper.dev/api-key"
      }
    ]
  },
  {
    title: "期刊评价与文档解析",
    items: [
      {
        id: "EasyscholarKey",
        key: "easyscholar_secret_key",
        field: "easyscholarSecretKey",
        fields: ["easyscholarSecretKey"],
        env: ["EASYSCHOLAR_SECRET_KEY"],
        label: "easyScholar",
        description: "分区、影响因子与期刊预警",
        url: "https://www.easyscholar.cc",
        stripSpaces: true
      },
      {
        id: "MineruToken",
        key: "mineru_api_token",
        field: "mineruApiToken",
        fields: ["mineruApiToken", "mineruApiKey"],
        env: ["MINERU_API_TOKEN"],
        label: "MinerU",
        channel: "mineru",
        description: "云端解析 PDF、PPTX 与教材",
        url: "https://mineru.net/apiManage/token",
        credential: "Token"
      }
    ]
  },
  {
    title: "访问配额与联系信息",
    items: [
      {
        id: "S2Key",
        key: "semantic_scholar_api_key",
        field: "s2ApiKey",
        fields: ["s2ApiKey"],
        env: ["S2_API_KEY", "SEMANTIC_SCHOLAR_API_KEY"],
        label: "Semantic Scholar",
        description: "提高检索配额",
        url: "https://www.semanticscholar.org/product/api#api-key-form"
      },
      {
        id: "OpenalexKey",
        key: "openalex_api_key",
        field: "openalexApiKey",
        fields: ["openalexApiKey"],
        env: ["OPENALEX_API_KEY"],
        label: "OpenAlex",
        description: "提高检索配额",
        url: "https://openalex.org/settings/api"
      },
      {
        id: "PoliteEmail",
        key: "polite_email",
        field: "politeEmail",
        fields: ["politeEmail"],
        env: ["POLITE_EMAIL", "OPENALEX_EMAIL", "CROSSREF_EMAIL", "UNPAYWALL_EMAIL"],
        label: "联系邮箱",
        isEmail: true,
        description: "Polite Pool 与 Unpaywall",
        url: "https://unpaywall.org/products/api"
      }
    ]
  }
];

export const API_FIELDS = CONFIG_GROUPS.flatMap((group) => group.items);
export const SECRET_FIELDS = API_FIELDS.filter((item) => !item.isEmail);
export const CONFIG_SOURCES = { panel: "面板设置", userConfig: "插件配置", systemEnv: "环境变量" };

export function cleanSecretInput(raw, stripAllWhitespace = false) {
  if (typeof raw !== "string") return "";
  let s = raw.trim().replace(/^["']+|["']+$/g, "").trim();
  s = s.replace(/^Bearer\s+/i, "").trim();
  if (stripAllWhitespace) {
    s = s.replace(/\s+/g, "");
  }
  return s;
}

export function maskCredentialValue(val, isEmail = false) {
  const s = String(val || "").trim();
  if (!s) return "";
  if (isEmail) {
    const atIdx = s.indexOf("@");
    if (atIdx > 2) return `${s.slice(0, 2)}•••${s.slice(atIdx)}`;
    return s;
  }
  if (s.length >= 10) {
    return `${s.slice(0, 3)}••••••${s.slice(-2)}`;
  }
  return "••••••••";
}
// @browser-shared-end

export const CHANNELS = API_FIELDS.map((item) => ({
  key: item.key,
  fields: item.fields,
  email: Boolean(item.isEmail),
  stripSpaces: Boolean(item.stripSpaces),
  env: item.env,
  portal: item.url
}));

export const API_PORTAL_URLS = Object.fromEntries(CHANNELS.map(({ key, portal }) => [key, portal]));
export const CHANNEL_BY_FIELD = new Map(CHANNELS.flatMap((channel) => channel.fields.map((field) => [field, channel])));
export const SECRET_ENV_NAMES = new Set(
  CHANNELS.flatMap(({ env, email }) => (email ? [] : [`USER_CONFIG_${env[0]}`, ...env]))
);
export const CREDENTIAL_ENV_NAMES = [...new Set(CHANNELS.flatMap(({ env }) => [`USER_CONFIG_${env[0]}`, ...env]))];
