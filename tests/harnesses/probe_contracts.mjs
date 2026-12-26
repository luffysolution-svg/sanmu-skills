// Manual only. Never run as a side effect of importing the test suite.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function probes(env) {
  const doi = "10.1038/nature14539";
  const batch = env.MINERU_BATCH_ID;
  const miner = env.MINERU_API_TOKEN || env.MINERU_TOKEN;
  const sci = env.SCIVERSE_API_KEY || env.SCIVERSE_API_TOKEN;
  const easy = env.EASYSCHOLAR_SECRET_KEY;
  return {
    openalex: {
      url: "https://api.openalex.org/works/doi:" + doi + "?select=id,title" +
        (env.OPENALEX_API_KEY ? "&api_key=" + encodeURIComponent(env.OPENALEX_API_KEY) : ""),
      check: data => typeof data?.id === "string" && typeof data?.title === "string"
    },
    semantic: {
      url: "https://api.semanticscholar.org/graph/v1/paper/DOI:" + doi + "?fields=title",
      headers: (env.S2_API_KEY || env.SEMANTIC_SCHOLAR_API_KEY) ? { "x-api-key": env.S2_API_KEY || env.SEMANTIC_SCHOLAR_API_KEY } : {},
      check: data => typeof data?.paperId === "string" && typeof data?.title === "string"
    },
    sciverse: sci && {
      url: "https://api.sciverse.space/meta-catalog?collection=papers&include_sample_values=false",
      headers: { Authorization: "Bearer " + sci },
      check: data => Array.isArray(data?.fields) && data.fields.length > 0
    },
    easyscholar: easy && {
      url: "https://www.easyscholar.cc/open/getPublicationRank?publicationName=Nature&secretKey=" + encodeURIComponent(easy),
      check: data => data?.code === 200 && !!data.data?.officialRank
    },
    mineru: miner && batch && /^[a-zA-Z0-9_-]{1,128}$/.test(batch) && {
      url: "https://mineru.net/api/v4/extract-results/batch/" + batch,
      headers: { Authorization: "Bearer " + miner },
      check: data => data?.code === 0 && Array.isArray(data.data?.extract_result)
    },
    zotero: {
      url: "http://127.0.0.1:23119/api/users/0/collections?limit=1",
      headers: { "Zotero-Allowed-Request": "1" },
      check: (data, headers) => Array.isArray(data) && headers.has("zotero-api-version")
    },
    dsh: env.DSH_PACKAGE_JSON && {
      local: env.DSH_PACKAGE_JSON,
      check: data => /^0\.3\./.test(data.version) && typeof data.name === "string" && /dsh|deepseek/i.test(data.name)
    }
  };
}

export async function probe(name, env, request = fetch) {
  const spec = probes(env)[name];
  if (!spec) return { name, status: "missing_input" };
  try {
    if (spec.local) {
      const manifest = JSON.parse(await readFile(spec.local, "utf8"));
      return { name, status: spec.check(manifest) ? "version_ok" : "version_mismatch" };
    }
    const response = await request(spec.url, {
      headers: { Accept: "application/json", ...spec.headers }, redirect: "error", signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { name, status: "http_error", http: response.status };
    }
    const valid = spec.check(await response.json(), response.headers);
    return { name, status: valid ? "ok" : "unexpected_schema", http: response.status };
  } catch (error) {
    return { name, status: error.name === "TimeoutError" ? "timeout" : error.name === "SyntaxError" ? "invalid_json" : "unavailable" };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const names = [...new Set(process.argv.slice(2))];
  const allowed = Object.keys(probes({}));
  if (!names.length || names.some(name => !allowed.includes(name))) {
    console.log("Select sources explicitly: node tests/harnesses/probe_contracts.mjs " + allowed.join(" | "));
    if (names.length) process.exitCode = 2;
  } else {
    for (const name of names) {
      const result = await probe(name, process.env);
      console.log(JSON.stringify(result));
      if (!["ok", "version_ok"].includes(result.status)) process.exitCode = 1;
    }
  }
}
