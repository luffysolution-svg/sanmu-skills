#!/usr/bin/env python
"""Conservative LaTeX normalization over shared Markdown source spans.

Ambiguous OCR (unknown commands, multiple/truncated tags) is preserved for
source review. Parsing/compilation can detect errors, not certify accuracy.
"""
from __future__ import annotations

import argparse
import re
from pathlib import Path

from console_output import safe_print as print
# Keep the historical scanner imports available for consumers of this script.
from markdown_resources import (TEXT_GROUP, MathSpan, escaped, group_end, mask_math,
                                protected_markdown, protected_ranges, scan_math)

CJK = r'\u4e00-\u9fff'
GREEK = {
    r'\alpha': 'α', r'\beta': 'β', r'\gamma': 'γ', r'\delta': 'δ',
    r'\varepsilon': 'ε', r'\epsilon': 'ε', r'\theta': 'θ', r'\lambda': 'λ',
    r'\mu': 'μ', r'\nu': 'ν', r'\rho': 'ρ', r'\sigma': 'σ', r'\tau': 'τ',
    r'\varphi': 'φ', r'\phi': 'φ', r'\chi': 'χ', r'\psi': 'ψ', r'\omega': 'ω',
    r'\Delta': 'Δ', r'\Sigma': 'Σ', r'\Omega': 'Ω',
}
MISC = {r'\circ': '°', r'\times': '×', r'\cdot': '·', r'\pm': '±', r'\approx': '≈',
        r'\geq': '≥', r'\leq': '≤', r'\infty': '∞', r'\sim': '∼', r'\rightarrow': '→'}
# Match a COMPLETE control word; never split a prefix of a valid macro.
STUCK_COMMANDS = re.compile(r'\\(?:vert(?:Hg|[A-Za-z])|cdotkg)(?![A-Za-z])')


def _fix_stuck_commands(text: str) -> str:
    def _repl(m: re.Match) -> str:
        s = m[0]
        if s.startswith(r'\vert'):
            return r'\vert ' + s[5:]
        return r'\cdot kg'
    return STUCK_COMMANDS.sub(_repl, text)


def normalize_math(text: str) -> str:
    """Normalize only explicit known OCR words and scoped font aliases.

    Never inject delimiters or rewrite text-mode contents, arrows or tags.
    Unscoped font declarations already have valid TeX semantics; keep them.
    """
    out, pos = [], 0
    while pos < len(text):
        opaque = TEXT_GROUP.match(text, pos)
        if opaque and not escaped(text, pos):
            end = group_end(text, opaque.end() - 1)
            if end:
                out.append(text[pos:end])
                pos = end
                continue
        if text[pos] == '\\' and not escaped(text, pos):
            command = re.match(r'\\[A-Za-z]+', text[pos:])
            if command:
                word = command[0]
                if word in (r'\rm', r'\it'):
                    next_pos = pos + len(word)
                    brace = next_pos
                    while brace < len(text) and text[brace].isspace():
                        brace += 1
                    if brace < len(text) and text[brace] == '{' and group_end(text, brace):
                        out.append(r'\mathrm' if word == r'\rm' else r'\mathit')
                        pos = next_pos
                        continue
                out.append(_fix_stuck_commands(word))
                pos += len(word)
                continue
        # {\rm ...} is a scoped declaration, including nested braces.
        if text[pos] == '{' and not escaped(text, pos):
            scoped = re.match(r'\{\s*\\(rm|it)\b\s+', text[pos:])
            end = group_end(text, pos)
            if scoped and end:
                name = 'mathrm' if scoped[1] == 'rm' else 'mathit'
                out.append('{\\' + name + '{' + normalize_math(text[pos + scoped.end():end - 1]) + '}}')
                pos = end
                continue
        if text.startswith('<<', pos) and not escaped(text, pos):
            out.append(r'\ll ')
            pos += 2
            continue
        if text.startswith('>>', pos) and not escaped(text, pos):
            out.append(r'\gg ')
            pos += 2
            continue
        if text[pos] == '<' and not escaped(text, pos):
            out.append(r'\lt' if pos + 1 < len(text) and text[pos + 1].isspace() else r'\lt ')
            pos += 1
            continue
        if text[pos] == '>' and not escaped(text, pos):
            out.append(r'\gt' if pos + 1 < len(text) and text[pos + 1].isspace() else r'\gt ')
            pos += 1
            continue
        out.append(text[pos])
        pos += 1
    return ''.join(out)


def _math_skeleton(body: str, include_text: bool = False) -> str:
    """Remove text-mode groups and escaped literals before bracket checks."""
    out, pos = [], 0
    while pos < len(body):
        group = TEXT_GROUP.match(body, pos)
        if group:
            end = group_end(body, group.end() - 1)
            if end:
                if include_text:
                    out.append(_math_skeleton(body[group.end():end - 1], include_text=True))
                pos = end
                continue
        command = re.match(r'\\(?:[A-Za-z]+|.)', body[pos:])
        if command:
            # \left. and \right) are intentionally asymmetric delimiters.
            if command[0] in (r'\left', r'\right', r'\middle'):
                return ''
            pos += command.end()
            continue
        out.append(body[pos])
        pos += 1
    return ''.join(out)


def fix_inline_parens(text: str) -> str:
    """Move only an unmatched boundary bracket with a visible prose mate."""
    out, cursor = [], 0
    spans = scan_math(text)[0]
    for index, span in enumerate(spans):
        prose, body = text[cursor:span.start()], span.body
        prefix, suffix = '', ''
        skeleton = _math_skeleton(body)
        visible = _math_skeleton(body, include_text=True)
        text_brackets = any(skeleton.count(c) != visible.count(c) for c in '()[]')
        line_so_far = ''.join(out).rsplit('\n', 1)[-1] + prose
        if not span.display and skeleton and not text_brackets:
            for opening, closing, full_open, full_close in [('(', ')', '（', '）'), ('[', ']', '［', '］')]:
                if body.endswith(closing) and skeleton.count(closing) == skeleton.count(opening) + 1:
                    unmatched_full = line_so_far.count(full_open) > line_so_far.count(full_close)
                    unmatched_ascii = line_so_far.count(opening) > line_so_far.count(closing)
                    if (prose.rstrip().endswith((opening, full_open)) or unmatched_full or unmatched_ascii) and closing not in skeleton[:-1]:
                        suffix = full_close if (prose.rstrip().endswith(full_open) or unmatched_full) else closing
                        body = body[:-1].rstrip()
                        break
                if body.startswith(opening) and skeleton.count(opening) == skeleton.count(closing) + 1:
                    line_tail = text[span.end():].split('\n', 1)[0]
                    after = mask_math(line_tail).split('`', 1)[0]
                    has_mate = bool(re.match(r'[^$\n`]*?' + re.escape(closing) + '|' + r'[^$\n`]*?' + re.escape(full_close), after))
                    if not has_mate:
                        line_tail = line_tail.split('`', 1)[0]
                        for other_span in spans[index + 1:]:
                            if other_span.start() > span.end() + len(line_tail):
                                break
                            if not other_span.display:
                                other_sk = _math_skeleton(other_span.body)
                                if other_span.body.endswith(closing) and other_sk.count(closing) == other_sk.count(opening) + 1:
                                    has_mate = True
                                    break
                    if has_mate:
                        prefix, body = opening, body[1:].lstrip()
                        break
        close = {r'\(': r'\)', r'\[': r'\]'}.get(span.delimiter, span.delimiter)
        out.extend((prose, prefix, span.delimiter, body, close, suffix))
        cursor = span.end()
    return ''.join(out) + text[cursor:]


def split_leading_prose(tex: str) -> tuple[str | None, str, str | None]:
    """Recover a leading text fragment only with its explicit trailing mate."""
    match = re.match(rf'\s*\\text\s*\{{([^{{}}]*[{CJK}][^{{}}]*)\}}\s*', tex)
    if not match:
        return None, tex, None
    fragment = match[1].strip()
    # Chemical names such as KOH(质量分数 are meaningful text within math.
    # Only a leading Chinese prose fragment is eligible for extraction.
    if not re.match(rf'[{CJK}]', fragment):
        return None, tex, None
    if fragment.count('（') - fragment.count('）') == 1:
        closer = '）'
    elif fragment.count('(') - fragment.count(')') == 1:
        closer = ')'
    else:
        return None, tex, None
    rest = tex[match.end():].rstrip()
    tail = re.search(r'([)）])\s*([。．.、,;；]*)$', rest)
    if not tail or (closer == '）' and tail[1] not in ')）'):
        return None, tex, None
    core = rest[:tail.start()].rstrip()
    if not core or any(_math_skeleton(core).count(a) != _math_skeleton(core).count(b) for a, b in [('(', ')'), ('[', ']')]):
        return None, tex, None
    return fragment, core, closer + tail[2]


SUB_MAP = str.maketrans('0123456789+-=()aehijklmnoprstuvx', '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ')
SUP_MAP = str.maketrans('0123456789+-=()ni', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ')


def _sub_repl(m: re.Match) -> str:
    return m.group(1).translate(SUB_MAP)


def _sup_repl(m: re.Match) -> str:
    return m.group(1).translate(SUP_MAP)


def plain_text(text: str) -> str:
    """Lossy plain-text helper for headings/alt; never used on formula bodies."""
    text = re.sub(r'\\(?:mathrm|mathbf|text|operatorname|mathit)\{([^{}]*)\}', r'\1', text)
    symbols = {**GREEK, **MISC}
    text = re.sub(r'\\[A-Za-z]+', lambda m: symbols.get(m[0], m[0]), text)
    text = re.sub(r'\\([a-zA-Z]+)', lambda m: ' ' + m[1] if len(m[1]) > 1 else m[1], text)
    text = re.sub(r'_\{([^{}]+)\}', _sub_repl, text)
    text = re.sub(r'_([0-9a-zA-Z+-=()])', _sub_repl, text)
    text = re.sub(r'\^\{([^{}]+)\}', _sup_repl, text)
    text = re.sub(r'\^([0-9+-=()ni])', _sup_repl, text)
    text = text.replace('$', '').replace('^2', '²').replace('^3', '³')
    text = re.sub(r'\s*\{\s*°\s*\}', '°', text)
    text = re.sub(r'[{}]', '', text).replace('*', '')
    return re.sub(r'\s+', ' ', text).strip()


def normalize_heading(text: str) -> str:
    """Format heading text preserving math formulas and avoiding bare underscore pseudo-subscripts."""
    text = re.sub(r'^\\\*\s*|^[*＊]\s*', '★ ', text.strip())
    # Unwrap top-level font wrappers outside math
    text = re.sub(r'\\(?:textbf|mathbf)\{([^{}]*)\}', r'\1', text)
    # If text has math spans, normalize math inside them while protecting non-math parts
    spans, _ = scan_math(text)
    if spans:
        out, cursor = [], 0
        for span in spans:
            prose = text[cursor:span.start()]
            prose = re.sub(r'(?<=[A-Za-z\u4e00-\u9fff])_([0-9a-zA-Z+-=()])', _sub_repl, prose)
            prose = re.sub(r'(?<=[A-Za-z\u4e00-\u9fff])_\{([^{}]+)\}', _sub_repl, prose)
            out.append(prose)
            body = normalize_math(span.body)
            close = {r'\(': r'\)', r'\[': r'\]'}.get(span.delimiter, span.delimiter)
            out.extend((span.delimiter, body, close))
            cursor = span.end()
        tail = text[cursor:]
        tail = re.sub(r'(?<=[A-Za-z\u4e00-\u9fff])_([0-9a-zA-Z+-=()])', _sub_repl, tail)
        tail = re.sub(r'(?<=[A-Za-z\u4e00-\u9fff])_\{([^{}]+)\}', _sub_repl, tail)
        out.append(tail)
        res = ''.join(out)
    else:
        res = re.sub(r'(?<=[A-Za-z\u4e00-\u9fff])_([0-9a-zA-Z+-=()])', _sub_repl, text)
        res = re.sub(r'(?<=[A-Za-z\u4e00-\u9fff])_\{([^{}]+)\}', _sub_repl, res)
    return re.sub(r'[ \t]+', ' ', res).strip()


def normalize_prose_brackets(text: str) -> str:
    """Normalize non-syntactic ASCII square brackets in prose to Chinese full-width ［...］.

    Prevents Markdown/Obsidian link parser from intercepting explanatory brackets containing
    math or Chinese text, while preserving actual Markdown links, images, footnotes, and citations.
    """
    ranges = protected_ranges(text)
    math = scan_math(text)[0]
    protected = [False] * len(text)
    for start, stop in ranges:
        protected[start:stop] = [True] * (stop - start)
    # Mask formula internals so citation brackets inside math remain untouched,
    # while an explanatory bracket around the complete formula can be changed.
    chars = list(text)
    for span in math:
        chars[span.start():span.end()] = 'M' * (span.end() - span.start())
    masked = ''.join(chars)
    result = list(text)
    for match in re.finditer(r'\[([^\[\]\n]+)\]', masked):
        start, stop = match.span()
        if protected[start] or escaped(text, start):
            continue
        inner = text[start + 1:stop - 1]
        if re.fullmatch(r'[\d\s,–—\-]+', inner) or inner.startswith('^'):
            continue
        contains_math = any(start < span.start() and span.end() < stop for span in math)
        if contains_math or re.search(r'[一-鿿]', inner):
            result[start], result[stop - 1] = '［', '］'
    return ''.join(result)


def math_issues(body: str) -> list[str]:
    """Structural issues which a tolerant renderer might otherwise accept."""
    issues = []
    # Text groups are opaque even when they mention a literal \\tag.
    structural = []
    pos = 0
    while pos < len(body):
        group = TEXT_GROUP.match(body, pos)
        if group:
            end = group_end(body, group.end() - 1)
            if end:
                structural.append(' ')
                pos = end
                continue
        structural.append(body[pos])
        pos += 1
    source = ''.join(structural)
    tags = [m for m in re.finditer(r'\\tag\b\*?', source) if not escaped(source, m.start())]
    if len(tags) > 1:
        issues.append('Multiple tags; Agent must review source (no numbering guessed)')
    for tag in tags:
        arg = re.match(r'\s*\{', source[tag.end():])
        start = tag.end() + arg.end() - 1 if arg else -1
        end = group_end(source, start) if arg else None
        if end is None or not source[start + 1:end - 1].strip() or re.search(r'\d\.\s*$', source[start + 1:end - 1]):
            issues.append('Truncated or empty tag; Agent must review source')
    depth = 0
    for pos, char in enumerate(body):
        if escaped(body, pos):
            continue
        if char == '{':
            depth += 1
        elif char == '}':
            depth -= 1
            if depth < 0:
                break
    if depth:
        issues.append('Unbalanced braces; Agent must review source')
    skeleton = _math_skeleton(body)
    visible = _math_skeleton(body, include_text=True)
    # A visible bracket can legitimately span math and text submodes, e.g.
    # [\\text{Au(NO}_{3})_{3}]. Never repair those group boundaries.
    if any(skeleton.count(a) != skeleton.count(b) and visible.count(a) != visible.count(b)
           for a, b in [('(', ')'), ('[', ']')]):
        issues.append('Unbalanced parentheses/brackets; Agent must review source')
    return issues


def paren_issues(text: str) -> list[str]:
    spans, parse_issues = scan_math(text)
    return [item['error'] for item in parse_issues] + [f'{message}: {span.body[:80]}' for span in spans for message in math_issues(span.body)]


def process(text: str) -> str:
    out, cursor = [], 0
    for span in scan_math(text)[0]:
        out.append(text[cursor:span.start()])
        leading, body, trailing = split_leading_prose(normalize_math(span.body))
        if leading:
            out.append(leading)
        close = {r'\(': r'\)', r'\[': r'\]'}.get(span.delimiter, span.delimiter)
        out.extend((span.delimiter, body, close))
        if trailing:
            out.append(trailing)
        cursor = span.end()
    out.append(text[cursor:])
    return normalize_prose_brackets(fix_inline_parens(''.join(out)))


def main() -> None:
    parser = argparse.ArgumentParser(description='保守公式归一化；歧义必须由 Agent 核对原文')
    parser.add_argument('mode', choices=['fix', 'check'])
    parser.add_argument('files', nargs='+')
    args = parser.parse_args()
    failed = False
    for name in args.files:
        path = Path(name)
        from portable_paths import read_text
        original = read_text(path)
        if args.mode == 'check':
            issues = paren_issues(original)
            failed |= bool(issues)
            print(f'{path.name}: {len(issues)} 个结构/定界问题（编译检查请运行 validate_math.cjs）')
            for item in issues:
                print(f'  {item}')
        else:
            fixed = process(original)
            print(fixed if len(args.files) == 1 else f'<!-- {path.name} -->\n{fixed}', end='')
    if failed:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
