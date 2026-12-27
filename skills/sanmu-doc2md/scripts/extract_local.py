"""Extract PDF text and images or PPTX content for the existing Markdown builders. No uploads."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

from build_support import contained, relative_name

CAP_RE = re.compile(
    r"^\s*(?:图|表|(?:Extended\s+Data\s+)?(?:Fig(?:ure)?\.?|Table|Scheme)|(?:Supplemental|Supplementary)\s+(?:Figure|Table|Note)|附图)\s*[S]?[\d一二三四五六七八九十]+",
    re.I,
)
HEAD_RE = re.compile(
    r"^(?:Abstract|Introduction|Results?(?:\s+and\s+Discussion)?|Discussion|Conclusions?|Methods?|Experimental(?:\s+Section)?|Supporting\s+Information|Supplementary\s+Information|References|Acknowledgments?|摘要|引言|实验部分|结果与讨论|结论|参考文献|\d+(?:\.\d+)*\s+\S.{1,70})$",
    re.I,
)


def norm_box(x0, y0, x1, y1, w, h):
    if w <= 0 or h <= 0:
        return [0, 0, 1000, 1000]

    def clamp(v):
        return max(0, min(1000, int(round(v))))

    return [clamp(x0 * 1000.0 / w), clamp(y0 * 1000.0 / h), clamp(x1 * 1000.0 / w), clamp(y1 * 1000.0 / h)]


def pdf_blocks(fpath, img_dir):
    content_list = []
    import fitz

    with fitz.open(fpath) as doc:
        for pno, page in enumerate(doc):
            pw, ph = float(page.rect.width or 612), float(page.rect.height or 792)
            page_imgs = []
            for idx_img, img_info in enumerate(page.get_images(full=True)):
                xref = img_info[0]
                try:
                    base_img = doc.extract_image(xref)
                    raw_bytes = base_img.get("image")
                    img_ext = base_img.get("ext", "png")
                    if not raw_bytes or base_img.get("width", 0) < 36 or base_img.get("height", 0) < 36:
                        continue
                    rects = page.get_image_rects(xref)
                    if not rects:
                        continue
                    r = rects[0]
                    fname = f"p{pno + 1}_img{idx_img + 1}.{img_ext}"
                    contained(img_dir, fname).write_bytes(raw_bytes)
                    blk = {
                        "type": "image",
                        "img_path": f"images/{fname}",
                        "image_caption": [],
                        "image_footnote": [],
                        "page_idx": pno,
                        "bbox": norm_box(r.x0, r.y0, r.x1, r.y1, pw, ph),
                    }
                    page_imgs.append(blk)
                    content_list.append(blk)
                except (RuntimeError, ValueError, IndexError):
                    print(f"Skipped an unreadable image on page {pno + 1}", file=sys.stderr)
            for b in page.get_text("blocks"):
                if len(b) >= 7 and b[6] != 0:
                    continue
                raw_blk = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]+", " ", str(b[4] or ""))
                txt = re.sub(r"[ \t]+", " ", raw_blk).strip()
                if not txt:
                    continue
                txt_flat = re.sub(r"\s*\n\s*", " ", txt).strip()
                bx = norm_box(b[0], b[1], b[2], b[3], pw, ph)
                if CAP_RE.match(txt_flat) and page_imgs:
                    nearest = min(page_imgs, key=lambda im: abs(im["bbox"][3] - bx[1]))
                    if not nearest["image_caption"]:
                        nearest["image_caption"].append(txt_flat)
                        continue
                entry = {"type": "text", "text": txt_flat, "page_idx": pno, "bbox": bx}
                if (pno == 0 and len(content_list) == 0 and len(txt_flat) < 220) or HEAD_RE.match(txt_flat):
                    entry["text_level"] = 1
                content_list.append(entry)

        return content_list, len(doc)


def slide_blocks(fpath, img_dir):
    from markdown_figures import load_source

    pages = load_source(fpath)
    blocks = []
    for index, slide in enumerate(pages):
        for text in slide["texts"]:
            box = norm_box(*text["box"], 1, 1)
            block = dict(type="text", text=text["text"], page_idx=index, bbox=box)
            if box[1] < 160 and len(text["text"]) <= 60:
                block["text_level"] = 1
            blocks.append(block)
        for number, picture in enumerate(slide["pictures"], 1):
            ext = picture["ext"]
            if not re.fullmatch(r"[a-zA-Z0-9]+", ext):
                raise ValueError("Invalid slide image extension")
            name = f"s{index + 1}_img{number}.{ext}"
            contained(img_dir, name).write_bytes(picture["blob"])
            blocks.append(
                dict(
                    type="image",
                    page_idx=index,
                    bbox=norm_box(*picture["box"], 1, 1),
                    img_path="images/" + name,
                    image_caption=[],
                    image_footnote=[],
                )
            )
    return blocks, len(pages)


def extract(source, directory, identity, mode):
    folder = contained(directory, "raw/" + relative_name(identity, component=True))
    images = contained(directory, f"raw/{identity}/images")
    images.mkdir(parents=True, exist_ok=True)
    read = slide_blocks if source.suffix.lower() == ".pptx" else pdf_blocks
    blocks, pages = read(source, images)
    text_pages = {b["page_idx"] for b in blocks if b["type"] == "text"}
    if not text_pages:
        raise ValueError(f"{source.name} 没有可提取的原生文字。扫描件需要 OCR，未上传文件。")
    if len(text_pages) < pages:
        print(f"{source.name} 有 {pages - len(text_pages)} 页未提取到文字，请核对原页。", file=sys.stderr)
    data = (json.dumps(blocks, ensure_ascii=False, indent=2) + "\n").encode()
    contained(folder, "content_list.json").write_bytes(data)
    hashes = {"content_list.json": hashlib.sha256(data).hexdigest()}
    for block in blocks:
        if "img_path" in block:
            name = block["img_path"]
            hashes[name] = hashlib.sha256(contained(folder, name).read_bytes()).hexdigest()
    contained(folder, "_ok").write_text(json.dumps({"sha256": hashes}, indent=2) + "\n", encoding="utf-8")
    if mode == "book":
        part = dict(
            id=identity,
            start_page=1,
            end_page=pages,
            pages=pages,
            bytes=source.stat().st_size,
            path=str(source),
        )
        manifest = dict(source=str(source), pages=pages, chunk_size=pages, parts=[part])
        contained(directory, "manifest.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
    return folder


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Local PDF or PPTX")
    dest = parser.add_mutually_exclusive_group(required=True)
    dest.add_argument(
        "--out-root", type=Path, help="Create a new extraction workspace with raw/ for later assembly"
    )
    dest.add_argument("--out", type=Path, help="Build Markdown in a new directory (paper or slides)")
    parser.add_argument(
        "--mode", choices=["research", "book", "slides"], help="Default: research for PDF, slides for PPTX"
    )
    parser.add_argument("--id", help="Single item identifier under raw/")
    parser.add_argument(
        "--si", type=Path, help="Extract supplementary PDF alongside the main PDF with --out-root"
    )
    parser.add_argument("--agent-index", action="store_true", help="Include page mappings with --out")
    parser.add_argument("--resume-job", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    source = args.source.resolve(strict=True)
    pptx = source.suffix.lower() == ".pptx"
    mode = args.mode or ("slides" if pptx else "research")
    if not source.is_file() or (pptx and mode != "slides") or source.suffix.lower() not in (".pdf", ".pptx"):
        parser.error("Expected PDF or PPTX slides")
    if args.si and (mode != "research" or args.si.suffix.lower() != ".pdf" or not args.si.is_file()):
        parser.error("--si requires a research paper and a supplementary PDF")
    if args.out and (args.si or mode == "book" or args.resume_job):
        parser.error("Use --out-root for SI, books or managed jobs")
    if args.agent_index and not args.out:
        parser.error("Pass --agent-index to the Markdown builder when using --out-root")
    identity = relative_name(
        args.id or {"research": "main", "book": "part01", "slides": "slides01"}[mode], component=True
    )
    if args.si and identity.casefold() == "si":
        parser.error("Use a distinct ID for the main paper")
    if args.out and (not args.out.name or args.out.exists() or args.out.is_symlink()):
        parser.error("--out must be a new directory")
    directory = args.out_root or args.out.with_name("." + args.out.name + ".local")
    if directory.is_symlink():
        parser.error("Refusing linked output path")
    directory.mkdir(parents=True, exist_ok=args.resume_job)
    folder = extract(source, directory, identity, mode)
    if args.si:
        extract(args.si.resolve(), directory, "si", mode)
    if args.out_root:
        print(json.dumps({"status": "ok", "items": 2 if args.si else 1, "raw": str(folder.parent)}))
        return 0
    scripts = Path(__file__).resolve().parent
    if mode == "research":
        command = [scripts / "build_research_document.py", "--pdf", source, "--raw", folder]
    else:
        command = [scripts / "build_markdown.py", "--mode", "slides", "--raw", folder.parent]
        if not pptx:
            command.extend(["--pdf", source])
    if args.agent_index:
        command.append("--agent-index")
    return subprocess.run([sys.executable, *command, "--out", args.out]).returncode


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ImportError, OSError, ValueError, RuntimeError) as error:
        sys.exit(str(error))
