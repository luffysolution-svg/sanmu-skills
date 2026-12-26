import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveEnvPath, readUserConfigFromEnv, resolveHostPaths } from "./runtime-context.mjs";
import { buildRelationshipGraph } from "./graph.mjs";
import { formatZoteroBasenameJs, inspectLocalDocumentFile } from "./doc2md-files.mjs";
import { stopKatexPreviewServer } from "./doc2md-jobs.mjs";
import { handleRequest, startStdio } from "./protocol.mjs";

export {
  handleRequest,
  startStdio,
  resolveEnvPath,
  readUserConfigFromEnv,
  resolveHostPaths,
  buildRelationshipGraph,
  formatZoteroBasenameJs,
  inspectLocalDocumentFile,
  stopKatexPreviewServer
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await startStdio();
}
