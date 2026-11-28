import { looksLikeMath } from "./latex.js";

const ZERO_WIDTH_RE = /[\u200b\u200c\u200d\u2060\ufeff\u00ad]/g;
const DOLLAR_FORMULA_RE = /\$[^$\n]+\$/g;
const MATH_SEGMENT_RE = /[^\u3400-\u4dbf\u4e00-\u9fff\u3000-\u303f\uff00-\uffef#`]+/g;

const SUPERSCRIPT_MAP = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁺": "+",
  "⁻": "-",
  "⁼": "=",
  "⁽": "(",
  "⁾": ")",
  "ⁿ": "n",
  "ⁱ": "i",
  "ᵃ": "a",
  "ᵇ": "b",
  "ᶜ": "c",
  "ᵈ": "d",
  "ᵉ": "e",
  "ᶠ": "f",
  "ᵍ": "g",
  "ʰ": "h",
  "ʲ": "j",
  "ᵏ": "k",
  "ˡ": "l",
  "ᵐ": "m",
  "ᵒ": "o",
  "ᵖ": "p",
  "ʳ": "r",
  "ˢ": "s",
  "ᵗ": "t",
  "ᵘ": "u",
  "ᵛ": "v",
  "ʷ": "w",
  "ˣ": "x",
  "ʸ": "y",
  "ᶻ": "z",
};

const SUBSCRIPT_MAP = {
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
  "₊": "+",
  "₋": "-",
  "₌": "=",
  "₍": "(",
  "₎": ")",
  "ₐ": "a",
  "ₑ": "e",
  "ₕ": "h",
  "ᵢ": "i",
  "ⱼ": "j",
  "ₖ": "k",
  "ₗ": "l",
  "ₘ": "m",
  "ₙ": "n",
  "ₒ": "o",
  "ₚ": "p",
  "ᵣ": "r",
  "ₛ": "s",
  "ₜ": "t",
  "ᵤ": "u",
  "ᵥ": "v",
  "ₓ": "x",
};

const SUPERSCRIPT_CHARS = Object.keys(SUPERSCRIPT_MAP).join("");
const SUBSCRIPT_CHARS = Object.keys(SUBSCRIPT_MAP).join("");

function translateScriptRun(run, map) {
  return Array.from(run, (character) => map[character] ?? character).join("");
}

function replaceScriptRuns(value, pattern, map, operator) {
  return value.replace(pattern, (match, base, run) => (
    base ? `${base}${operator}{${translateScriptRun(run, map)}}` : match
  ));
}

function mergeIntegralBounds(value) {
  const bound = "([^\\n，。；：]{1,32})";
  const pattern = new RegExp(
    `\\\\int[ \\t]*\\n[ \\t]*${bound}\\n[ \\t]*${bound}(?:\\n[ \\t]*)+`,
    "g",
  );
  let previous;
  let output = value;

  do {
    previous = output;
    output = output.replace(pattern, (match, lower, upper) => (
      `\\int_{${lower.trim()}}^{${upper.trim()}} `
    ));
  } while (output !== previous);

  return output;
}

function mergeVerticalParenthesizedScripts(value) {
  let output = value;
  let previous;

  do {
    previous = output;
    output = output
      .replace(
        /([A-Za-z)])\s*\n\s*\(\s*\n\s*([^\n()]{1,40})\n\s*([^\n()]{1,40})\n?\s*\)/g,
        (match, base, inner, exponent) => (
          `${base}^{(${inner.trim()}^{${exponent.trim()}})}`
        ),
      )
      .replace(
        /([A-Za-z)])\s*\n\s*\(\s*\n\s*([^\n()]{1,40})\)/g,
        (match, base, exponent) => `${base}^{(${exponent.trim()})}`,
      );
  } while (output !== previous);

  return output;
}

function mergeLooseVerticalExponents(value) {
  return value.replace(
    /([A-Za-z0-9)\]}])[ \t]*\n[ \t]*([A-Za-z][A-Za-z0-9]{0,5}|[0-9]+)[ \t]*(?=\n)/g,
    (match, base, exponent) => `${base}^{${exponent}}`,
  );
}

function mergeVerticalExponents(value) {
  return value.replace(
    /(^|[^A-Za-z])e[ \t]*\n[ \t]*([^，。；：\n]{1,32})\n[ \t]*/g,
    (match, prefix, exponent) => `${prefix}e^{${exponent.trim()}}`,
  );
}

function wrapSpacedExponents(value) {
  const atom = String.raw`(?:-?\\int[ \t]*[A-Za-z0-9]+(?:\([^)\n]*\))?[ \t]*dx|-\([^)\n]+\)|-[A-Za-z0-9]+(?:\([^)\n]*\))?|[A-Za-z0-9]+(?:\([^)\n]*\))?)`;
  const pattern = new RegExp(
    String.raw`(?<![A-Za-z]{2})e[ \t]+(${atom})(?=\s|$|[),;])`,
    "g",
  );
  let previous;
  let output = value;

  do {
    previous = output;
    output = output.replace(pattern, (match, exponent) => (
      `e^{${exponent.replace(/[ \t]+/g, " ")}}`
    ));
  } while (output !== previous);

  return output;
}

/**
 * Stage 1: turn the pseudo-math characters copied from rendered AI output
 * back into deterministic text or LaTeX.
 */
export function normalizeUnicodeMath(input) {
  let value = String(input ?? "").replace(/\r\n?/g, "\n");
  value = value.replace(ZERO_WIDTH_RE, "");
  value = value.replace(/\u2212/g, "-");

  value = replaceScriptRuns(
    value,
    new RegExp(`([A-Za-z0-9)\\]}])([${SUPERSCRIPT_CHARS}]+)`, "g"),
    SUPERSCRIPT_MAP,
    "^",
  );
  value = replaceScriptRuns(
    value,
    new RegExp(`([A-Za-z0-9)\\]}])([${SUBSCRIPT_CHARS}]+)`, "g"),
    SUBSCRIPT_MAP,
    "_",
  );

  value = value
    .replace(/∫/g, "\\int ")
    .replace(/∬/g, "\\iint ")
    .replace(/∭/g, "\\iiint ")
    .replace(/∞/g, "\\infty ")
    .replace(/→/g, "\\to ")
    .replace(/≤/g, "\\le ")
    .replace(/≥/g, "\\ge ")
    .replace(/≠/g, "\\ne ")
    .replace(/⋅/g, "\\cdot ");
  value = mergeVerticalParenthesizedScripts(value);
  value = mergeIntegralBounds(value);
  value = mergeLooseVerticalExponents(value);
  value = mergeVerticalExponents(value);
  value = wrapSpacedExponents(value);
  return value;
}

/**
 * Stage 2: repair both the full-width U+2217 star and unpaired bold markers.
 * Markers inside a valid dollar formula are left alone because they can be
 * multiplication syntax.
 */
export function normalizeMarkdownStars(input) {
  return String(input ?? "")
    .replace(/\u2217/g, "*")
    .split("\n")
    .map((line) => {
      let output = "";
      let cursor = 0;
      let inFormula = false;
      let markers = 0;

      while (cursor < line.length) {
        if (line[cursor] === "$") {
          inFormula = !inFormula;
          output += "$";
          cursor += 1;
          continue;
        }
        if (!inFormula && line.startsWith("**", cursor)) {
          markers += 1;
          output += "**";
          cursor += 2;
          continue;
        }
        output += line[cursor];
        cursor += 1;
      }

      if (markers % 2 === 0) return output;
      const last = output.lastIndexOf("**");
      if (last === -1) return output;
      if (last >= output.trimEnd().length - 2) {
        return `${output.slice(0, last)}${output.slice(last + 2)}`;
      }
      return `${output}**`;
    })
    .join("\n");
}

function findNextDollar(value, start) {
  for (let index = start; index < value.length; index += 1) {
    if (value[index] === "$") return index;
  }
  return -1;
}

function cleanFormulaBody(body) {
  return String(body ?? "")
    .replace(/^\s*\*\*/, "")
    .replace(/\*\*\s*$/, "")
    .trim();
}

/**
 * Stage 3: remove empty/malformed delimiters and pair only bodies that still
 * look like mathematics. Unmatched dollar signs become ordinary text.
 */
export function repairDollarDelimiters(input) {
  let value = String(input ?? "")
    .replace(/\$\$\s*\$\$/g, " ")
    .replace(/\$\$([\s\S]+?)\$\$/g, (match, body) => `$${body.trim()}$`)
    .replace(/\$\s*\$/g, " ");
  let output = "";
  let cursor = 0;

  while (cursor < value.length) {
    if (value[cursor] !== "$") {
      output += value[cursor];
      cursor += 1;
      continue;
    }

    const closing = findNextDollar(value, cursor + 1);
    if (closing === -1) {
      cursor += 1;
      continue;
    }

    const body = cleanFormulaBody(value.slice(cursor + 1, closing));
    if (body && looksLikeMath(body)) {
      output += `$${body}$`;
      cursor = closing + 1;
      continue;
    }

    output += value.slice(cursor + 1, closing).replace(/\*\*/g, "");
    cursor = closing + 1;
  }

  return output;
}

function transformOutsideFormulas(value, transform) {
  let output = "";
  let last = 0;
  const pattern = new RegExp(DOLLAR_FORMULA_RE.source, "g");
  let match;

  while ((match = pattern.exec(value)) !== null) {
    output += transform(value.slice(last, match.index));
    output += match[0];
    last = match.index + match[0].length;
  }
  output += transform(value.slice(last));
  return output;
}

function wrapBareTextSegment(segment) {
  // 已经是公式（\[...\] / \(...\) / $...$）的片段不能再套一层 $，否则会多出孤立美元符
  if (/\$|\\\[|\\\]|\\\(|\\\)/.test(segment)) return segment;
  if (!/[\^_\\]/.test(segment)) return segment;
  const lead = segment.match(/^\s*/u)?.[0] ?? "";
  const trail = segment.match(/\s*$/u)?.[0] ?? "";
  const core = segment
    .slice(lead.length, segment.length - trail.length)
    .replace(/\s+/g, " ")
    .trim();
  const leadingBold = core.startsWith("**") ? "**" : "";
  const withoutLeading = leadingBold ? core.slice(2) : core;
  const trailingBold = withoutLeading.endsWith("**") ? "**" : "";
  const math = trailingBold
    ? withoutLeading.slice(0, -2).trim()
    : withoutLeading;
  if (!math || !looksLikeMath(math)) return segment;
  return `${lead}${leadingBold}$${math}$${trailingBold}${trail}`;
}

function maskProtectedTextCommands(input) {
  const replacements = new Map();
  let nextCodePoint = 0xe100;
  let output = "";
  let cursor = 0;
  const opener = /\\(?:text|mbox)\s*\{/g;
  let match;

  while ((match = opener.exec(input)) !== null) {
    output += input.slice(cursor, match.index);
    let index = match.index + match[0].length;
    let depth = 1;
    while (index < input.length && depth > 0) {
      if (input[index] === "\\") {
        index += 2;
        continue;
      }
      if (input[index] === "{") depth += 1;
      if (input[index] === "}") depth -= 1;
      index += 1;
    }
    if (depth > 0) {
      output += input.slice(match.index);
      cursor = input.length;
      break;
    }

    const bodyStart = match.index + match[0].length;
    const body = input.slice(bodyStart, index - 1);
    const masked = body.replace(/[^\s]/gu, (character) => {
      if (!replacements.has(character)) {
        replacements.set(character, String.fromCodePoint(nextCodePoint));
        nextCodePoint += 1;
      }
      return replacements.get(character);
    });
    output += `${match[0]}${masked}}`;
    cursor = index;
  }

  output += input.slice(cursor);
  return {
    value: output,
    restore(value) {
      let restored = value;
      for (const [character, placeholder] of replacements) {
        restored = restored.replaceAll(placeholder, character);
      }
      return restored;
    },
  };
}

/**
 * Stage 4: wrap complete bare LaTeX spans. Chinese, full-width punctuation and
 * Markdown markers are boundaries; whitespace inside a span is preserved.
 */
export function wrapBareLatexSegments(input) {
  const value = String(input ?? "")
    .replace(/^[ \t]*={3,}[ \t]*/gm, "")
    .replace(/[ \t]*={3,}[ \t]*(?=\n|$)/g, "")
    .replace(/[ \t]+(?=#{1,6}[ \t]+)/g, "\n");
  return transformOutsideFormulas(value, (text) => {
    const protectedText = maskProtectedTextCommands(text);
    const pattern = new RegExp(MATH_SEGMENT_RE.source, "g");
    const wrapped = protectedText.value.replace(pattern, wrapBareTextSegment);
    return protectedText.restore(wrapped);
  });
}

/**
 * The sole normalization entry for AI-authored Markdown + LaTeX. The returned
 * string is handed to Markdown/Formula, which own the final KaTeX rendering.
 */
export function renderAiText(text) {
  let value = normalizeUnicodeMath(text);
  value = normalizeMarkdownStars(value);
  value = repairDollarDelimiters(value);
  value = wrapBareLatexSegments(value);
  return value;
}
