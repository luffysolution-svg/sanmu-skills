"""Source matching, local figures and table rendering."""
from __future__ import annotations
import hashlib
import io
import re
from portable_paths import safe_path
from build_support import asset_path
from difflib import SequenceMatcher
from pathlib import Path
from unicodedata import normalize
try:
    from PIL import Image
except ImportError:
    Image = None
try:
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE
except ImportError:
    Presentation = None


# 页眉页脚等已知的重复元素（按需增补）
SKIP_TEXT = {'材料分析测试方法'}
# 纯序号标签，如图中 "(a)" "(1)" "a."
LABEL_ONLY = re.compile(r'^[（(]?[a-zA-Z0-9][）)]?[.、]?$')
# 图片说明匹配
CAPTION = re.compile(r'^\s*(?:图|表|(?:Extended\s+Data\s+)?(?:Fig(?:ure)?\.?|Table))\s*[\d一二三四五六七八九十]', re.I)


def nkey(text: str) -> str:
    """归一化用于比较：去掉空白与标点，只留可比较字符。"""
    text = normalize('NFKC', text).casefold()
    return ''.join(c for c in text if c.isalnum() or '\u4e00' <= c <= '\u9fff')


def box_of(item: dict) -> tuple[float, float, float, float]:
    """MinerU bbox 是 0-1000 归一化坐标。"""
    box = item.get('bbox') or [0, 0, 0, 0]
    return (box[0] / 1000, box[1] / 1000, box[2] / 1000, box[3] / 1000)


def overlap(inner, outer) -> float:
    """inner 被 outer 覆盖的面积比例。"""
    x0, y0 = max(inner[0], outer[0]), max(inner[1], outer[1])
    x1, y1 = min(inner[2], outer[2]), min(inner[3], outer[3])
    if x1 <= x0 or y1 <= y0:
        return 0.0
    area = (inner[2] - inner[0]) * (inner[3] - inner[1])
    return 0.0 if area <= 0 else (x1 - x0) * (y1 - y0) / area


def union_box(boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes))


# ---------------------------------------------------------------- 源文件（PPTX）

def flatten_paragraphs(lines: list[str]) -> str:
    """把 PPT 文本框里的硬换行还原成连贯段落。"""
    if not lines:
        return ''
    flat = lines[0]
    for line in lines[1:]:
        if re.match(r'^(?:[（(]?\d+[）)]|[①②③④⑤⑥⑦⑧⑨⑩]|[A-Za-z][.、)）])', line) or re.match(r'^\d+[.、]', line):
            flat += '\n' + line
        elif re.search(r'[A-Za-z0-9]$', flat) and re.match(r'^[A-Za-z0-9]', line):
            flat += ' ' + line
        else:
            flat += line
    return flat


def load_source(path: Path) -> list[dict]:
    """读 PPTX：每页返回原生文本框和图片（含二进制）。"""
    if Presentation is None:
        raise RuntimeError('需要 python-pptx：pip install python-pptx')
    prs = Presentation(safe_path(path))
    sw, sh = prs.slide_width, prs.slide_height
    pages = []
    for slide in list(prs.slides):
        texts, pictures, unsafe = [], [], []
        for shape in slide.shapes:
            box = (shape.left / sw, shape.top / sh,
                   (shape.left + shape.width) / sw, (shape.top + shape.height) / sh)
            if shape.shape_type == MSO_SHAPE_TYPE.PICTURE and shape.width >= sw * 0.035 and shape.height >= sh * 0.025:
                transformed = (bool(shape.rotation) or any(abs(getattr(shape, key, 0)) > 1e-8
                               for key in ('crop_left', 'crop_top', 'crop_right', 'crop_bottom'))
                               or any(getattr(shape._element.spPr.xfrm, key, False) for key in ('flipH', 'flipV')))
                if transformed:
                    unsafe.append(box)
                else:
                    pictures.append({'box': box, 'ext': shape.image.ext, 'blob': shape.image.blob})
            elif shape.shape_type == MSO_SHAPE_TYPE.GROUP:
                unsafe.append(box)
            elif shape.has_text_frame and shape.text.strip():
                unsafe.append(box)
                lines = [re.sub(r'[ \t]+', ' ', x).strip()
                         for x in shape.text_frame.text.split('\n')]
                text = flatten_paragraphs([x for x in lines if x])
                if not text or text in SKIP_TEXT:
                    continue
                texts.append({'box': box, 'text': text, 'key': nkey(text)})
            else:
                unsafe.append(box)
        pages.append({'texts': texts, 'pictures': pictures, 'unsafe_pictures': unsafe})
    return pages


def best_text_match(block: dict, texts: list[dict], used: set, key: str):
    """按位置重叠 + 相似度找源文件里对应的文本框。"""
    box = box_of(block)
    best = None
    for index, cand in enumerate(texts):
        if index in used or not cand['key']:
            continue
        cover = overlap(box, cand['box'])
        if cover < 0.5:
            continue
        sim = SequenceMatcher(None, key, cand['key']).ratio()
        score = cover * 0.4 + sim * 0.6
        if best is None or score > best[0]:
            best = (score, index, cand, cover, sim)
    return best


def best_picture_match(box, pictures: list[dict], used: set):
    best = None
    for index, pic in enumerate(pictures):
        if index in used:
            continue
        score = min(overlap(box, pic['box']), overlap(pic['box'], box))
        if best is None or score > best[0]:
            best = (score, index, pic)
    if best and best[0] >= 0.98:
        return best
    return None


# ---------------------------------------------------------------- 图片落盘

class FigureStore:
    """图片按内容哈希命名，天然去重。"""

    def __init__(self, image_dir: Path):
        self.image_dir = image_dir
        self.count = 0

    def store(self, blob: bytes, ext: str) -> str | None:
        if Image is None:
            raise RuntimeError('需要 Pillow 校验图片')
        with Image.open(io.BytesIO(blob)) as im:
            im.load()
            if im.format in ('PNG', 'JPEG'):
                ext = 'jpg' if im.format == 'JPEG' else 'png'
            else:
                buffer = io.BytesIO()
                im.convert('RGBA').save(buffer, format='PNG')
                blob, ext = buffer.getvalue(), 'png'
        digest = hashlib.sha256(blob).hexdigest()
        name = f'{digest}.{ext}'
        self.image_dir.mkdir(parents=True, exist_ok=True)
        target = self.image_dir / name
        if not target.exists():
            target.write_bytes(blob)
        return name

    def native_pdf_image(self, page, box):
        """Extract only an exact, untransformed standalone image region.

        Any vector, text, second image, clipping ambiguity, mask or rotated image
        falls back to a rendered crop, which preserves the page composition.
        """
        try:
            import fitz
            region = fitz.Rect(box[0] * page.rect.width, box[1] * page.rect.height,
                               box[2] * page.rect.width, box[3] * page.rect.height)
            infos = [info for info in page.get_image_info(xrefs=True)
                     if fitz.Rect(info['bbox']).intersects(region)]
            if len(infos) != 1 or not infos[0].get('xref'):
                return None
            info = infos[0]
            if any(abs(a - b) > .5 for a, b in zip(info['bbox'], region)):
                return None
            a, b, c, d, _, _ = info['transform']
            if a <= 0 or d <= 0 or abs(b) > 1e-6 or abs(c) > 1e-6:
                return None
            marks = [(kind, bbox) for kind, bbox in page.get_bboxlog()
                     if fitz.Rect(bbox).intersects(region)]
            if len(marks) != 1 or marks[0][0] != 'fill-image':
                return None
            image = page.parent.extract_image(info['xref'])
            if not image or image.get('smask') or image.get('colorspace') not in (1, 3):
                return None
            return image['image'], image['ext']
        except Exception:
            return None

    def crop(self, pdf_page, box: tuple, scale: int = 1920) -> bytes | None:
        """裁图失败交还调用方，由其尝试原 OCR 图。"""
        try:
            import fitz
            x0 = max(0.0, box[0]) * pdf_page.rect.width
            y0 = max(0.0, box[1]) * pdf_page.rect.height
            x1 = min(1.0, box[2]) * pdf_page.rect.width
            y1 = min(1.0, box[3]) * pdf_page.rect.height
            if x1 <= x0 or y1 <= y0:
                return None
            factor = max(3.0, scale / pdf_page.rect.width)
            pix = pdf_page.get_pixmap(matrix=fitz.Matrix(factor, factor),
                                      clip=fitz.Rect(x0, y0, x1, y1), alpha=False)
            return pix.tobytes('png')
        except Exception:
            return None


# ---------------------------------------------------------------- 主装配

def captions_of(items: list[dict]) -> list[str]:
    values = []
    for item in items:
        for field in ('image_caption', 'chart_caption', 'table_caption', 'image_footnote', 'chart_footnote'):
            content = item.get(field) or []
            if isinstance(content, str):
                content = [content]
            for entry in content:
                text = str(entry).strip()
                if text and not LABEL_ONLY.match(text):
                    values.append(text)
    labeled = [v for v in values if CAPTION.match(v)]
    result = []
    for text in labeled + values:
        if text not in result:
            result.append(text)
    return result


def table_markdown(html: str, store: FigureStore | None = None, ocr_dir: Path | None = None,
                   image_dir_name: str = '') -> str:
    """MinerU 的 table_body 是 HTML，转成 Markdown 表格，并安全提取嵌入在单元格内的图片（如二维码、图标）。"""
    try:
        from bs4 import BeautifulSoup
    except ImportError as exc:
        raise RuntimeError('需要 beautifulsoup4 转换表格') from exc
    # 保护单元格公式中的 < 和 >，避免被 HTML 解析器当作未闭合标签吞噬（如 $x << R_c$）
    safe_html = re.sub(r'(\$[^$]+\$)', lambda m: m.group(1).replace('<', '&lt;').replace('>', '&gt;'), html)
    soup = BeautifulSoup(safe_html, 'html.parser')
    table = soup.find('table')
    if not table:
        return ''

    # 提取并替换单元格中的 <img> 为标准 Markdown 图片引用
    if store is not None and ocr_dir is not None and image_dir_name:
        for img in table.find_all('img'):
            src = img.get('src') or ''
            src_path = asset_path(ocr_dir, src)
            if not src_path.is_file():
                raise ValueError(f'缺少表格内嵌图片: {src_path}')
            saved_name = store.store(src_path.read_bytes(), src_path.suffix.lstrip('.'))
            if saved_name:
                alt = re.sub(r'[\[\]\n|]', ' ', img.get('alt', '表内图'))
                img.replace_with(f'![{alt}](images/{image_dir_name}/{saved_name})')

    grid, spans = [], {}
    for ri, tr in enumerate(table.find_all('tr')):
        row = {c: v for (r, c), v in spans.items() if r == ri}
        ci = 0
        for cell in tr.find_all(['td', 'th'], recursive=False):
            while ci in row:
                ci += 1
            value = re.sub(r'\s+', ' ', cell.get_text(' ', strip=True)).replace('|', r'\vert')
            rowspan, colspan = int(cell.get('rowspan', 1)), int(cell.get('colspan', 1))
            for dx in range(colspan):
                row[ci + dx] = value if dx == 0 else ''
                for dy in range(1, rowspan):
                    spans[(ri + dy, ci + dx)] = value if dx == 0 else ''
            ci += colspan
        grid.append(row)
    width = max((max(r, default=-1) + 1 for r in grid), default=0)
    if not width:
        return ''
    rows = [[r.get(i, '') for i in range(width)] for r in grid]
    out = ['| ' + ' | '.join(rows[0]) + ' |',
           '| ' + ' | '.join(['---'] * width) + ' |']
    out += ['| ' + ' | '.join(r) + ' |' for r in rows[1:]]
    return '\n'.join(out)
