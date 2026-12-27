import { closeSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, extname } from "node:path";
import { loadDoc2mdJob } from "./doc2md-jobs.mjs";
import { assertReadablePath, isWithin, resolveInlineMarkdownImages } from "./storage.mjs";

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
  const inlineImages = resolveInlineMarkdownImages(markdown, dirname(file), {
    allowedRoots: [root],
    maxImages: 16,
    maxBytesEach: 1024 * 1024,
    maxTotalBytes: 6 * 1024 * 1024
  });
  const figures = Object.values(inlineImages);
  return { markdown, figures, inlineImages, truncated: statSync(file).size > size };
}

export { previewDocument };
