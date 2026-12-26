import { getEffectiveConfig } from "../config.mjs";
import { zoteroTools } from "../runtime-context.mjs";
import { BASKET_TOOLS } from "./basket-tools.mjs";
import { CORE_TOOLS } from "./core-tools.mjs";
import { DOC2MD_TOOLS } from "./doc2md-tools.mjs";
import { EXTENDED_TOOLS } from "./extended-tools.mjs";
import { SEARCH_TOOLS } from "./search-tools.mjs";
import { getOrAuthorizeZoteroWriteKey, invalidateZoteroProbeCache } from "../zotero.mjs";

const TOOLS = [
  ...CORE_TOOLS,
  ...SEARCH_TOOLS,
  ...BASKET_TOOLS,
  ...EXTENDED_TOOLS,
  ...DOC2MD_TOOLS
];

if (zoteroTools) {
  TOOLS.push({
    name: "zotero_library",
    description: zoteroTools.description,
    visibility: ["model", "app"],
    inputSchema: zoteroTools.inputSchema,
    execute: async (input) => {
      const { settings } = getEffectiveConfig();
      const out = await zoteroTools.executeZoteroLibrary(input, {
        baseUrl: settings.zoteroUrl,
        authorize: getOrAuthorizeZoteroWriteKey
      });
      if (["update_item", "add_note", "create_collection"].includes(input.action)) invalidateZoteroProbeCache();
      return out;
    }
  });
}

for (const tool of TOOLS) tool.inputSchema.additionalProperties = false;

export { TOOLS };
