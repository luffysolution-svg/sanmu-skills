// Offline pure-JS Markdown + native MathML + GFM table + safe image renderer.
import { esc, safeWebUrl } from "./paper-view.mjs";

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;

/** @type {Record<string, string>} */
const MATH_SYMBOLS = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
  lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ",
  varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ",
  varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  times: "×", cdot: "·", pm: "±", mp: "∓", div: "÷", ast: "∗", star: "⋆",
  circ: "∘", bullet: "•", oplus: "⊕", otimes: "⊗", odot: "⊙",
  leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈",
  sim: "∼", simeq: "≃", cong: "≅", equiv: "≡", propto: "∝", ll: "≪", gg: "≫",
  in: "∈", notin: "∉", ni: "∋", subset: "⊂", supset: "⊃", subseteq: "⊆",
  supseteq: "⊇", cup: "∪", cap: "∩", setminus: "∖", emptyset: "∅", varnothing: "∅",
  forall: "∀", exists: "∃", neg: "¬", lnot: "¬", land: "∧", lor: "∨",
  infty: "∞", partial: "∂", nabla: "∇", hbar: "ℏ", ell: "ℓ", Re: "ℜ", Im: "ℑ",
  aleph: "ℵ", wp: "℘", prime: "′", angle: "∠", perp: "⊥", parallel: "∥",
  degree: "°", deg: "°", angstrom: "Å", AA: "Å",
  rightarrow: "→", to: "→", leftarrow: "←", gets: "←", leftrightarrow: "↔",
  Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", iff: "⇔",
  longrightarrow: "⟶", longleftarrow: "⟵", longleftrightarrow: "⟷",
  mapsto: "↦", rightleftharpoons: "⇌", leftrightharpoons: "⇋",
  uparrow: "↑", downarrow: "↓", updownarrow: "↕",
  sum: "∑", prod: "∏", coprod: "∐", int: "∫", iint: "∬", iiint: "∭", oint: "∮",
  bigcup: "⋃", bigcap: "⋂", bigoplus: "⨁", bigotimes: "⨂",
  dots: "…", ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱",
  dagger: "†", ddagger: "‡", therefore: "∴", because: "∵",
  boxtimes: "⊠", square: "□", blacksquare: "■", triangle: "△", diamond: "◇", checkmark: "✓", textdegree: "°",
  langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
  mid: "|", Vert: "‖", lvert: "|", rvert: "|", lVert: "‖", rVert: "‖",
  backslash: "\\", "%": "%", "_": "_", "{": "{", "}": "}", "$": "$", "&": "&", "#": "#",
  ",": "\u2009", ";": "\u2005", ":": "\u2005", quad: "\u2001", qquad: "\u2001\u2001", " ": "\u00A0", "!": ""
};

/** @type {Record<string, string>} */
const FONT_VARIANTS = {
  mathrm: "normal", rm: "normal",
  mathbf: "bold", bf: "bold", bm: "bold", boldsymbol: "bold",
  mathit: "italic", it: "italic",
  mathcal: "script", mathbb: "double-struck", mathsf: "sans-serif", mathtt: "monospace",
  mathfrak: "fraktur"
};

/** @type {Record<string, string>} */
const ACCENTS = {
  hat: "^", widehat: "^", bar: "¯", overline: "¯", vec: "→", tilde: "~", widetilde: "~",
  dot: "˙", ddot: "¨", check: "ˇ", breve: "˘", acute: "´", grave: "`"
};

const BIG_OPS = new Set(["sum", "prod", "coprod", "int", "iint", "iiint", "oint", "bigcup", "bigcap", "lim", "max", "min", "sup", "inf"]);
const NAMED_FUNCS = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan",
  "sinh", "cosh", "tanh", "exp", "ln", "log", "lg", "lim", "limsup", "liminf",
  "max", "min", "sup", "inf", "arg", "det", "dim", "gcd", "ker", "Pr", "hom", "deg", "mod"
]);

/**
 * @param {string} src
 * @param {number} pos
 * @returns {{ text: string, end: number }}
 */
function readBraced(src, pos) {
  let i = pos;
  while (i < src.length && /\s/.test(src[i])) i++;
  if (i >= src.length) return { text: "", end: i };
  if (src[i] !== "{") {
    if (src[i] === "\\") {
      const m = src.slice(i).match(/^\\(?:[A-Za-z]+|.)/);
      const tok = m ? m[0] : src[i];
      return { text: tok, end: i + tok.length };
    }
    return { text: src[i], end: i + 1 };
  }
  let depth = 0;
  const start = i + 1;
  for (; i < src.length; i++) {
    if (src[i] === "\\" && i + 1 < src.length) { i++; continue; }
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return { text: src.slice(start, i), end: i + 1 };
    }
  }
  return { text: src.slice(start), end: src.length };
}

/**
 * @param {string} src
 * @param {number} pos
 * @returns {{ text: string | null, end: number }}
 */
function readBracket(src, pos) {
  let i = pos;
  while (i < src.length && /\s/.test(src[i])) i++;
  if (src[i] !== "[") return { text: null, end: pos };
  let depth = 0;
  const start = i + 1;
  for (; i < src.length; i++) {
    if (src[i] === "\\" && i + 1 < src.length) { i++; continue; }
    if (src[i] === "[") depth++;
    else if (src[i] === "]") {
      depth--;
      if (depth === 0) return { text: src.slice(start, i), end: i + 1 };
    }
  }
  return { text: null, end: pos };
}

/**
 * Convert a chemical formula like H2O, Ti3C2Tx, CO2, Fe^{2+} to MathML.
 * @param {string} formula
 * @returns {string}
 */
function renderChemical(formula) {
  const s = formula.trim();
  /** @type {string[]} */
  const out = [];
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) { out.push("<mspace width=\"0.2em\"/>"); i++; continue; }
    if (s.startsWith("->", i)) { out.push("<mo>→</mo>"); i += 2; continue; }
    if (s.startsWith("<=>", i)) { out.push("<mo>⇌</mo>"); i += 3; continue; }
    if (s[i] === "^" || s[i] === "_") {
      const op = s[i];
      const arg = readBraced(s, i + 1);
      const inner = renderMathNodes(arg.text, false, "normal");
      const base = out.length ? String(out.pop()) : "<mrow></mrow>";
      out.push(op === "^" ? `<msup>${base}<mrow>${inner}</mrow></msup>` : `<msub>${base}<mrow>${inner}</mrow></msub>`);
      i = arg.end;
      continue;
    }
    const elem = s.slice(i).match(/^([A-Z][a-z]*)(\d+)?/);
    if (elem) {
      const sym = `<mi mathvariant="normal">${esc(elem[1])}</mi>`;
      out.push(elem[2] ? `<msub>${sym}<mn>${esc(elem[2])}</mn></msub>` : sym);
      i += elem[0].length;
      continue;
    }
    const num = s.slice(i).match(/^\d+(?:\.\d+)?/);
    if (num) {
      out.push(`<mn>${esc(num[0])}</mn>`);
      i += num[0].length;
      continue;
    }
    out.push(`<mo>${esc(s[i])}</mo>`);
    i++;
  }
  return `<mrow>${out.join("")}</mrow>`;
}

/**
 * @param {string} env
 * @param {string} body
 * @param {boolean} display
 * @param {string} variant
 * @param {number} depth
 * @returns {string}
 */
function renderMatrixEnv(env, body, display, variant, depth) {
  const rows = body.trim().split(/\\\\(?:\[[^\]]*\])?/).filter((r) => r.trim() !== "");
  const mrows = rows.map((row) => {
    const cells = row.split("&").map((c) => `<mtd>${renderMathNodes(c.trim(), display, variant, depth + 1)}</mtd>`).join("");
    return `<mtr>${cells}</mtr>`;
  }).join("");
  const table = `<mtable>${mrows}</mtable>`;
  if (env === "pmatrix") return `<mrow><mo stretchy="true">(</mo>${table}<mo stretchy="true">)</mo></mrow>`;
  if (env === "bmatrix") return `<mrow><mo stretchy="true">[</mo>${table}<mo stretchy="true">]</mo></mrow>`;
  if (env === "Bmatrix") return `<mrow><mo stretchy="true">{</mo>${table}<mo stretchy="true">}</mo></mrow>`;
  if (env === "vmatrix") return `<mrow><mo stretchy="true">|</mo>${table}<mo stretchy="true">|</mo></mrow>`;
  if (env === "Vmatrix") return `<mrow><mo stretchy="true">‖</mo>${table}<mo stretchy="true">‖</mo></mrow>`;
  if (env === "cases") return `<mrow><mo stretchy="true">{</mo>${table}</mrow>`;
  return table;
}

/**
 * Recursive-descent LaTeX math -> MathML translator.
 * @param {string} src
 * @param {boolean} [display=false]
 * @param {string} [variant=""]
 * @param {number} [depth=0]
 * @returns {string}
 */
function renderMathNodes(src, display = false, variant = "", depth = 0) {
  if (!src || depth > 24) return esc(src || "");
  /** @type {{ html: string, bigOp?: boolean }[]} */
  const atoms = [];
  let i = 0;

  /** @param {string} raw @param {string} [overrideVariant] */
  const emitLetter = (raw, overrideVariant) => {
    const v = overrideVariant || variant;
    const cls = v === "bold" ? " class=\"math-bf\"" : "";
    const attr = v ? ` mathvariant="${v}"` : "";
    return `<mi${cls}${attr}>${esc(raw)}</mi>`;
  };

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }

    if (ch === "^" || ch === "_") {
      const baseItem = atoms.length ? atoms.pop() : { html: "<mrow></mrow>", bigOp: false };
      let sub = null;
      let sup = null;
      while (i < src.length && (src[i] === "^" || src[i] === "_")) {
        const op = src[i];
        const arg = readBraced(src, i + 1);
        const rendered = `<mrow>${renderMathNodes(arg.text, false, "", depth + 1)}</mrow>`;
        if (op === "_") sub = rendered;
        else sup = rendered;
        i = arg.end;
        while (i < src.length && /\s/.test(src[i])) i++;
      }
      const baseHtml = baseItem?.html || "<mrow></mrow>";
      const useLimits = Boolean(display && baseItem?.bigOp);
      if (sub && sup) {
        atoms.push({ html: useLimits ? `<munderover>${baseHtml}${sub}${sup}</munderover>` : `<msubsup>${baseHtml}${sub}${sup}</msubsup>` });
      } else if (sub) {
        atoms.push({ html: useLimits ? `<munder>${baseHtml}${sub}</munder>` : `<msub>${baseHtml}${sub}</msub>` });
      } else if (sup) {
        atoms.push({ html: useLimits ? `<mover>${baseHtml}${sup}</mover>` : `<msup>${baseHtml}${sup}</msup>` });
      }
      continue;
    }

    if (ch === "{") {
      const grp = readBraced(src, i);
      atoms.push({ html: `<mrow>${renderMathNodes(grp.text, display, variant, depth + 1)}</mrow>` });
      i = grp.end;
      continue;
    }

    if (ch === "\\") {
      const m = src.slice(i + 1).match(/^([A-Za-z]+|.)/);
      if (!m) { i++; continue; }
      const cmd = m[1];
      i += 1 + cmd.length;

      if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac" || cmd === "cfrac") {
        const num = readBraced(src, i);
        const den = readBraced(src, num.end);
        i = den.end;
        atoms.push({ html: `<mfrac><mrow>${renderMathNodes(num.text, false, variant, depth + 1)}</mrow><mrow>${renderMathNodes(den.text, false, variant, depth + 1)}</mrow></mfrac>` });
        continue;
      }
      if (cmd === "sqrt") {
        const root = readBracket(src, i);
        const rad = readBraced(src, root.end);
        i = rad.end;
        const inner = `<mrow>${renderMathNodes(rad.text, false, variant, depth + 1)}</mrow>`;
        atoms.push({ html: root.text !== null ? `<mroot>${inner}<mrow>${renderMathNodes(root.text, false, variant, depth + 1)}</mrow></mroot>` : `<msqrt>${inner}</msqrt>` });
        continue;
      }
      if (cmd === "text" || cmd === "textrm" || cmd === "textbf" || cmd === "textit" || cmd === "mbox" || cmd === "operatorname") {
        const arg = readBraced(src, i);
        i = arg.end;
        const style = cmd === "textbf" ? ' mathvariant="bold"' : cmd === "textit" ? ' mathvariant="italic"' : "";
        atoms.push({ html: `<mtext${style}>${esc(arg.text)}</mtext>` });
        continue;
      }
      if (cmd === "ce") {
        const arg = readBraced(src, i);
        i = arg.end;
        atoms.push({ html: renderChemical(arg.text) });
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(FONT_VARIANTS, cmd)) {
        const arg = readBraced(src, i);
        i = arg.end;
        atoms.push({ html: `<mrow>${renderMathNodes(arg.text, display, FONT_VARIANTS[cmd], depth + 1)}</mrow>` });
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(ACCENTS, cmd)) {
        const arg = readBraced(src, i);
        i = arg.end;
        atoms.push({ html: `<mover accent="true"><mrow>${renderMathNodes(arg.text, false, variant, depth + 1)}</mrow><mo>${ACCENTS[cmd]}</mo></mover>` });
        continue;
      }
      if (cmd === "underline") {
        const arg = readBraced(src, i);
        i = arg.end;
        atoms.push({ html: `<munder accentunder="true"><mrow>${renderMathNodes(arg.text, false, variant, depth + 1)}</mrow><mo>_</mo></munder>` });
        continue;
      }
      if (cmd === "left" || cmd === "right" || cmd === "big" || cmd === "Big" || cmd === "bigg" || cmd === "Bigg") {
        while (i < src.length && /\s/.test(src[i])) i++;
        if (src[i] === ".") { i++; continue; }
        let delim = src[i] || "";
        if (delim === "\\") {
          const dm = src.slice(i + 1).match(/^([A-Za-z]+|.)/);
          if (dm) { delim = MATH_SYMBOLS[dm[1]] ?? dm[1]; i += 1 + dm[1].length; }
        } else if (delim) { i++; }
        if (delim) atoms.push({ html: `<mo stretchy="true">${esc(delim)}</mo>` });
        continue;
      }
      if (cmd === "begin") {
        const envArg = readBraced(src, i);
        const envName = envArg.text.trim();
        const endTag = `\\end{${envName}}`;
        const endIdx = src.indexOf(endTag, envArg.end);
        if (endIdx >= 0) {
          let body = src.slice(envArg.end, endIdx);
          if (envName === "array") {
            const colSpec = readBraced(body, 0);
            body = body.slice(colSpec.end);
          }
          atoms.push({ html: renderMatrixEnv(envName, body, display, variant, depth + 1) });
          i = endIdx + endTag.length;
          continue;
        }
        i = envArg.end;
        continue;
      }
      if (cmd === "limits" || cmd === "nolimits" || cmd === "displaystyle" || cmd === "textstyle") continue;
      if (cmd === "not") {
        while (i < src.length && /\s/.test(src[i])) i++;
        if (src[i] === "=") { i++; atoms.push({ html: "<mo>≠</mo>" }); continue; }
        continue;
      }
      if (NAMED_FUNCS.has(cmd)) {
        atoms.push({ html: `<mi mathvariant="normal">${esc(cmd)}</mi>`, bigOp: BIG_OPS.has(cmd) });
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(MATH_SYMBOLS, cmd)) {
        const sym = MATH_SYMBOLS[cmd];
        if (!sym) continue;
        const isLetter = /^[α-ωΑ-ΩϵεϑϖϱςϕφÅℏℓℜℑℵ℘]$/.test(sym);
        atoms.push({
          html: isLetter ? emitLetter(sym) : `<mo>${esc(sym)}</mo>`,
          bigOp: BIG_OPS.has(cmd)
        });
        continue;
      }
      if (cmd === "\\") { atoms.push({ html: "<mspace linebreak=\"newline\"/>" }); continue; }
      atoms.push({ html: `<mi mathvariant="normal">${esc(cmd)}</mi>` });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const m = src.slice(i).match(/^\d+(?:\.\d+)?/);
      const num = m ? m[0] : ch;
      atoms.push({ html: `<mn>${esc(num)}</mn>` });
      i += num.length;
      continue;
    }

    if (/[A-Za-z]/.test(ch)) {
      if (variant === "normal") {
        const m = src.slice(i).match(/^[A-Za-z]+/);
        const word = m ? m[0] : ch;
        atoms.push({ html: emitLetter(word, "normal") });
        i += word.length;
      } else {
        atoms.push({ html: emitLetter(ch) });
        i++;
      }
      continue;
    }

    if (ch === "'") { atoms.push({ html: "<mo>′</mo>" }); i++; continue; }
    if (ch === "-") { atoms.push({ html: "<mo>−</mo>" }); i++; continue; }
    atoms.push({ html: `<mo>${esc(ch)}</mo>` });
    i++;
  }
  return atoms.map((a) => a.html).join("");
}

/**
 * Render one LaTeX math expression as safe native MathML.
 * @param {string} tex
 * @param {boolean} [display=false]
 * @returns {string}
 */
export function renderLatexToMathMl(tex, display = false) {
  const inner = renderMathNodes(String(tex || "").trim(), display);
  const tag = `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display ? "block" : "inline"}"><mrow>${inner}</mrow></math>`;
  return display ? `<div class="md-math-block">${tag}</div>` : `<span class="md-math-inline">${tag}</span>`;
}

/**
 * Resolve a Markdown image reference against inlineImages or safe HTTP(S) URLs.
 * @param {string} rawSrc
 * @param {Record<string, string> | null | undefined} inlineImages
 * @returns {string | null}
 */
function resolveImageSrc(rawSrc, inlineImages) {
  const clean = String(rawSrc || "").trim().replace(/^<|>$/g, "").replace(/\s+"[^"]*"\s*$/, "").trim();
  if (!clean) return null;
  if (inlineImages && typeof inlineImages === "object") {
    const direct = inlineImages[clean];
    if (typeof direct === "string" && SAFE_DATA_IMAGE_RE.test(direct)) return direct;
    let decoded = clean;
    try { decoded = decodeURIComponent(clean); } catch {}
    const byDecoded = inlineImages[decoded];
    if (typeof byDecoded === "string" && SAFE_DATA_IMAGE_RE.test(byDecoded)) return byDecoded;
    const base = decoded.split(/[\\/]/).pop() || "";
    if (base && typeof inlineImages[base] === "string" && SAFE_DATA_IMAGE_RE.test(inlineImages[base])) {
      return inlineImages[base];
    }
  }
  if (SAFE_DATA_IMAGE_RE.test(clean)) return clean;
  return safeWebUrl(clean);
}

/**
 * Render inline Markdown (code, math, images, links, bold, italic, strike).
 * @param {string} text
 * @param {Record<string, string> | null | undefined} inlineImages
 * @returns {string}
 */
function renderInline(text, inlineImages) {
  /** @type {string[]} */
  const slots = [];
  /** @param {string} html */
  const hold = (html) => {
    const idx = slots.push(html) - 1;
    return `\uE000${idx}\uE001`;
  };

  let out = String(text || "");

  // 1. Inline code spans
  out = out.replace(/`([^`\n]+)`/g, (_m, code) => hold(`<code>${esc(code)}</code>`));

  // 2. Display math written inline ($$...$$ or \[...\])
  out = out.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex) => hold(renderLatexToMathMl(tex, true)));
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex) => hold(renderLatexToMathMl(tex, true)));

  // 3. Inline LaTeX math ($...$ and \(...\))
  out = out.replace(/\\\(([^)\n]+?)\\\)/g, (_m, tex) => hold(renderLatexToMathMl(tex, false)));
  out = out.replace(/(?<!\\)\$(?!\s)((?:\\.|[^$\n\\])+?)(?<!\s)\$/g, (full, tex) => {
    // Avoid misparsing currency ranges like "$10 and $20" unless math-like.
    if (/^\d+(?:[.,]\d+)?$/.test(tex.trim())) return full;
    return hold(renderLatexToMathMl(tex, false));
  });
  out = out.replace(/(?<!\\)\$\s*((?:\\.|[^$\n\\])+?)\s*\$/g, (full, tex) => {
    if (!/[\\^_{}=]/.test(tex)) return full;
    return hold(renderLatexToMathMl(tex, false));
  });

  // 4. Obsidian wikilink images ![[file|alt]]
  out = out.replace(/!\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/g, (_m, ref, alt) => {
    const src = resolveImageSrc(ref, inlineImages);
    const label = (alt || ref || "").trim();
    if (!src) return hold(`<span class="md-img-missing">[图片: ${esc(label)}]</span>`);
    return hold(`<figure class="md-figure"><img src="${esc(src)}" alt="${esc(label)}" loading="lazy">${alt ? `<figcaption>${esc(alt.trim())}</figcaption>` : ""}</figure>`);
  });

  // 5. Standard Markdown images ![alt](src)
  out = out.replace(/!\[([^\]\n]*)\]\(([^)\n]+)\)/g, (_m, alt, ref) => {
    const src = resolveImageSrc(ref, inlineImages);
    const label = (alt || "").trim();
    if (!src) return hold(`<span class="md-img-missing">[图片${label ? `: ${esc(label)}` : ""}]</span>`);
    return hold(`<figure class="md-figure"><img src="${esc(src)}" alt="${esc(label || "论文配图")}" loading="lazy">${label ? `<figcaption>${esc(label)}</figcaption>` : ""}</figure>`);
  });

  // 6. Standard Markdown links [label](url)
  out = out.replace(/\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_m, label, rawUrl) => {
    const url = safeWebUrl(rawUrl.replace(/^<|>$/g, ""));
    if (!url) return esc(label);
    return hold(`<button type="button" class="md-link ext-link-btn" data-url="${esc(url)}" title="${esc(url)}">${esc(label)}</button>`);
  });

  // 6b. Safe academic inline sub/sup and line breaks (strictly attribute-free, inner text escaped)
  out = out.replace(/<(sup|sub)>([^<>\n]{1,40})<\/\1>/gi, (_m, tag, inner) => {
    const safeTag = tag.toLowerCase();
    return hold(`<${safeTag}>${esc(inner)}</${safeTag}>`);
  });
  out = out.replace(/<br\s*\/?>/gi, () => hold("<br>"));

  // Escape all remaining plain text before applying typography tags.
  out = esc(out);

  // 7. Bold, italic, strikethrough
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  out = out.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  out = out.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");

  // Restore placeholder tokens
  out = out.replace(/\uE000(\d+)\uE001/g, (_m, idx) => slots[Number(idx)] ?? "");
  return out;
}

/**
 * Split one Markdown table row into trimmed cell strings.
 * @param {string} line
 * @returns {string[]}
 */
function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") { cur += "|"; i++; continue; }
    if (trimmed[i] === "|") { cells.push(cur.trim()); cur = ""; continue; }
    cur += trimmed[i];
  }
  cells.push(cur.trim());
  return cells;
}

/** @param {string} line */
function isTableSeparator(line) {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length >= 1 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

/**
 * Render Markdown text with headings, GFM tables, lists, code blocks, images, and LaTeX MathML.
 * @param {string} markdown
 * @param {Record<string, string> | null} [inlineImages=null]
 * @returns {string}
 */
export function renderMarkdown(markdown, inlineImages = null) {
  const lines = String(markdown || "").replace(/\r\n?/g, "\n").split("\n");
  /** @type {string[]} */
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }

    // Fenced code blocks
    const fence = trimmed.match(/^(```+|~~~+)(.*)$/);
    if (fence) {
      const marker = fence[1][0].repeat(fence[1].length);
      const lang = fence[2].trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(`<pre class="md-code">${lang ? `<span class="md-code-lang">${esc(lang)}</span>` : ""}<code>${esc(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Display math blocks ($$ ... $$ or \[ ... \])
    if (trimmed.startsWith("$$") || trimmed === "\\[") {
      const isBracket = trimmed === "\\[";
      const closeTok = isBracket ? "\\]" : "$$";
      if (!isBracket && trimmed.length > 4 && trimmed.endsWith("$$")) {
        blocks.push(renderLatexToMathMl(trimmed.slice(2, -2), true));
        i++;
        continue;
      }
      const mathLines = [];
      const firstRest = isBracket ? "" : trimmed.slice(2);
      if (firstRest) mathLines.push(firstRest);
      i++;
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (cur.endsWith(closeTok)) {
          const before = cur.slice(0, cur.length - closeTok.length);
          if (before) mathLines.push(before);
          i++;
          break;
        }
        mathLines.push(lines[i]);
        i++;
      }
      blocks.push(renderLatexToMathMl(mathLines.join("\n"), true));
      continue;
    }

    // Headings
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      blocks.push(`<h${level} class="md-h${level}">${renderInline(heading[2], inlineImages)}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s{0,3}(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push("<hr class=\"md-hr\">");
      i++;
      continue;
    }

    // GFM Table
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const sepCells = splitTableRow(lines[i + 1]);
      const aligns = sepCells.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left"));
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h, idx) => `<th style="text-align:${aligns[idx] || "left"}">${renderInline(h, inlineImages)}</th>`).join("")}</tr></thead>`;
      const tbody = bodyRows.length
        ? `<tbody>${bodyRows.map((row) => `<tr>${headers.map((_h, idx) => `<td style="text-align:${aligns[idx] || "left"}">${renderInline(row[idx] || "", inlineImages)}</td>`).join("")}</tr>`).join("")}</tbody>`
        : "";
      blocks.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (/^\s{0,3}>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
        i++;
      }
      blocks.push(`<blockquote class="md-quote">${renderMarkdown(quoteLines.join("\n"), inlineImages)}</blockquote>`);
      continue;
    }

    // Unordered or ordered list
    const ulMatch = line.match(/^\s*[-*+]\s+(.+)$/);
    const olMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const items = [];
      while (i < lines.length) {
        const m = ordered ? lines[i].match(/^\s*\d+[.)]\s+(.+)$/) : lines[i].match(/^\s*[-*+]\s+(.+)$/);
        if (!m) break;
        let body = m[1];
        const task = !ordered && body.match(/^\[([ xX])\]\s+(.+)$/);
        if (task) {
          const checked = task[1].toLowerCase() === "x";
          items.push(`<li class="md-task"><input type="checkbox" disabled ${checked ? "checked" : ""}><span>${renderInline(task[2], inlineImages)}</span></li>`);
        } else {
          items.push(`<li>${renderInline(body, inlineImages)}</li>`);
        }
        i++;
      }
      blocks.push(ordered ? `<ol class="md-list">${items.join("")}</ol>` : `<ul class="md-list">${items.join("")}</ul>`);
      continue;
    }

    // Paragraph (collect contiguous plain lines)
    const para = [];
    while (i < lines.length) {
      const cur = lines[i];
      const t = cur.trim();
      if (!t || /^\s{0,3}(?:#{1,6}\s|>\s?|(?:---+|\*\*\*+|___+)\s*$|```|~~~|\$\$|\\\[)/.test(cur) ||
          /^\s*(?:[-*+]|\d+[.)])\s+/.test(cur) ||
          (cur.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))) {
        break;
      }
      para.push(cur);
      i++;
    }
    if (para.length) {
      blocks.push(`<p class="md-p">${renderInline(para.join("\n"), inlineImages).replace(/\n/g, "<br>")}</p>`);
    } else {
      i++;
    }
  }
  return blocks.join("");
}
