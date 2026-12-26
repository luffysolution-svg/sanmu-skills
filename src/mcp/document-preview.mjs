import { closeSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { loadDoc2mdJob } from "./doc2md-jobs.mjs";
import { assertReadablePath, isWithin } from "./storage.mjs";

// Only the recorded job output and its local raster figures are eligible.
function previewDocument(jobId) {
  const job = loadDoc2mdJob(jobId);
  const path = job?.stats?.primaryMarkdownPath;
  if (job?.status !== "completed" || !job.outDir || !path) throw new Error("该任务暂无可预览的解析稿。");
  const root = realpathSync(job.outDir);
  const file = realpathSync(path);
  if (!isWithin(root, file) || extname(file).toLowerCase() !== ".md" || !statSync(file).isFile()) {
    throw new Error("无法预览该解析稿。");
  }
  assertReadablePath(file);
  const buffer = Buffer.alloc(24576);
  const fd = openSync(file, "r");
  let size;
  try { size = readSync(fd, buffer); } finally { closeSync(fd); }
  const markdown = buffer.toString("utf8", 0, size);
  const figures = [];
  const links = markdown.matchAll(/!\[[^\]\n]*\]\(([^)\n]+)\)|!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]/g);
  let attempts = 0;
  for (const match of links) {
    if (++attempts > 16 || figures.length >= 2) break;
    try {
      const ref = decodeURIComponent((match[1] || match[2]).trim().replace(/^<|>$/g, ""));
      if (/^(?:[\\/]|[a-z]+:)/i.test(ref) || !/\.(?:png|jpe?g)$/i.test(ref)) continue;
      const candidate = resolve(dirname(file), ref);
      if (!isWithin(root, candidate)) continue;
      const image = realpathSync(candidate);
      if (!isWithin(root, image)) continue;
      assertReadablePath(image);
      const stat = statSync(image);
      if (!stat.isFile() || stat.size > 384 * 1024 || stat.size < 8) continue;
      const bytes = Buffer.alloc(stat.size);
      const imgFd = openSync(image, "r");
      try { readSync(imgFd, bytes); } finally { closeSync(imgFd); }
      const mime = bytes.readUInt32BE(0) === 0x89504e47 ? "png" : bytes.readUInt16BE(0) === 0xffd8 ? "jpeg" : null;
      if (mime) figures.push("data:image/" + mime + ";base64," + bytes.toString("base64"));
    } catch { /* Missing or unavailable images do not prevent reading the text. */ }
  }
  return { markdown, figures, truncated: statSync(file).size > size };
}

export { previewDocument };
