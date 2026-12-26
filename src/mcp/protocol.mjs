import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { claimBrowserPdf } from "./actions.mjs";
import { redactSecrets } from "./config.mjs";
import { INITIAL_WORKSPACE_ROOT, PANEL_HTML_PATH, closeBrowserPanel, requestScope, resolveEnvPath } from "./runtime-context.mjs";
import { isAbsolutePath } from "./storage.mjs";
import { TOOLS } from "./tools/registry.mjs";
import { validateInput, validateToolInput } from "./validation.mjs";
import { HTML_MIME, PANEL_URI, SURFACE_ID } from "../shared/contracts.mjs";
import { normalizePanel } from "../shared/panel-model.mjs";
import { formatMcpErrorEnvelope } from "../shared/errors.mjs";

function buildToolsList() {
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    execution: { taskSupport: "forbidden" },
    _meta: {
      ui: {
        resourceUri: PANEL_URI,
        surface: SURFACE_ID,
        visibility: t.visibility
      },
      ...(t.visibility.includes("model")
        ? { "openai/ui": { preferredModelDisplayMode: "fullscreen" } }
        : {})
    }
  }));
}

let toolQueue = Promise.resolve();

function resolveRequestWorkspace(params) {
  if (process.env.SANMU_HOST !== "codex" || resolveEnvPath(process.env.SANMU_WORKSPACE_ROOT)) return INITIAL_WORKSPACE_ROOT;
  const state = params?._meta?.["codex/sandbox-state"] || params?._meta?.["codex/sandbox-state-meta"];
  const cwd = state?.sandboxCwd;
  if (typeof cwd === "string" && cwd.trim()) {
    try {
      const path = cwd.startsWith("file:") ? fileURLToPath(cwd) : cwd;
      if (isAbsolutePath(path) && statSync(path).isDirectory()) return resolve(path);
    } catch {
      // Invalid or unavailable host metadata falls back to this process's initial workspace.
    }
  }
  return INITIAL_WORKSPACE_ROOT;
}

function legacyNoteInput(params) {
  validateInput({ type: "object" }, params || {});
  const input = {
    action: "set_note_tags", paperKey: params?.paperKey, paper: params?.paper,
    user_tags: params?.user_tags ?? params?.userTags,
    user_note: params?.user_note ?? params?.userNote
  };
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

async function handleToolRequest({ id, method, params }) {
  const legacyNote = method === "_set_paper_note_tags";
  try {
    let execute;
    let input;
    if (method === "_claim_browser_pdf") {
      // The legacy method takes the original, unwrapped PDF parameters.
      execute = () => claimBrowserPdf(params || {});
    } else {
      const name = legacyNote ? "manage_basket" : params?.name;
      const tool = TOOLS.find((entry) => entry.name === name);
      if (!tool) return { jsonrpc: "2.0", id, error: { code: -32601, message: `Tool not found: ${name}` } };
      input = legacyNote ? legacyNoteInput(params) : params.arguments === undefined ? {} : params.arguments;
      validateInput(tool.inputSchema, input);
      validateToolInput(name, input);
      execute = () => tool.execute(input);
    }
    // All writers share one queue. A rejected operation must not block the next request.
    const operation = toolQueue.then(() => requestScope.run({ root: resolveRequestWorkspace(params) }, execute));
    toolQueue = operation.catch(() => {});
    const out = await operation;
    if (legacyNote) {
      const paperKey = String(input.paperKey || input.paper.paper_key).trim();
      const { user_tags = [], user_note = "" } = out.structured.evidenceMap[paperKey] || {};
      out.text = `已保存文献标签与随手批注 (${paperKey})。`;
      out.structured.updatedNoteTags = { paperKey, user_tags, user_note };
    }
    return redactSecrets({
      jsonrpc: "2.0",
      id,
      result: {
        ...(out.isError ? { isError: true } : {}),
        content: [{ type: "text", text: out.text || "OK" }],
        structuredContent: (out.structured?.recentRuns || out.structured?.doc2mdJobs || out.structured?.activeDoc2mdJob)
          ? normalizePanel(out.structured) : out.structured || {}
      }
    });
  } catch (err) {
    const error = formatMcpErrorEnvelope(err, redactSecrets);
    const message = error.message;
    return {
      jsonrpc: "2.0", id,
      result: {
        isError: true,
        content: [{ type: "text", text: `[sanmu-paper-search error] ${message}` }],
        structuredContent: { error }
      }
    };
  }
}

async function handleRequest(message) {
  if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid JSON-RPC request" } };
  }
  const { id, method, params } = message;
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(params?.protocolVersion) ? params.protocolVersion : "2025-11-25",
        capabilities: {
          tools: { listChanged: true },
          resources: { listChanged: true },
          experimental: { "codex/sandbox-state": {} }
        },
        serverInfo: {
          name: "sanmu-paper-search",
          version: "__SANMU_VERSION_LITERAL__"
        }
      }
    };
  }
  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (method === "resources/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        resources: [
          {
            uri: PANEL_URI,
            name: "panel",
            mimeType: HTML_MIME
          }
        ]
      }
    };
  }
  if (method === "resources/read") {
    if (params?.uri !== PANEL_URI) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown resource URI: ${params?.uri}` }
      };
    }
    const html = existsSync(PANEL_HTML_PATH)
      ? readFileSync(PANEL_HTML_PATH, "utf8")
      : "<!doctype html><html><body>Panel asset missing</body></html>";
    return {
      jsonrpc: "2.0",
      id,
      result: {
        contents: [
          {
            uri: PANEL_URI,
            mimeType: HTML_MIME,
            text: html
          }
        ]
      }
    };
  }
  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: buildToolsList()
      }
    };
  }
  if (method === "tools/call" || method === "_claim_browser_pdf" || method === "_set_paper_note_tags") {
    return handleToolRequest(message);
  }
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  };
}

async function startStdio() {
  try {
    for await (const line of createInterface({ input: process.stdin })) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let message;
      try {
        message = JSON.parse(trimmed);
      } catch {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
        continue;
      }
      if (message && typeof message === "object" && !Array.isArray(message) && message.id === undefined) continue;
      let response;
      try {
        response = await handleRequest(message);
      } catch (err) {
        response = { jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32603, message: redactSecrets(err.message || "Internal error") } };
      }
      process.stdout.write(JSON.stringify(response) + "\n");
    }
  } finally {
    await closeBrowserPanel();
  }
}

export { handleRequest, startStdio };
