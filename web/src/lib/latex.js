import katex from "katex";

/**
 * Matches only the dollar delimiters that reach the component after
 * normalizeLatex(). The display form must stay first so "$$" is never
 * consumed as two inline formulas.
 */
export const FORMULA_PATTERN_SOURCE =
  String.raw`\$\$[\s\S]+?\$\$|\$(?!\$)[^$\n]+?\$(?!\$)`;
export const SPLIT = new RegExp(`(${FORMULA_PATTERN_SOURCE})`, "g");

export const FORMULA_OVERFLOW_STYLE = Object.freeze({
  maxWidth: "100%",
  minWidth: 0,
  overflowX: "auto",
  overflowY: "hidden",
});

export const INLINE_TRAILING_PUNCTUATION = new Set(
  Array.from("。，、；：）】》”？！"),
);

const MATH_CHARACTERS = new Set([
  ..."\\^=+-*/<>()[]{}".split(""),
  "'",
  "\u2019",
]);
const CHINESE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const DECIMAL = /^\d+(?:\.\d+)?$/;
const PURE_SYMBOL = /^[A-Za-z0-9\u0370-\u03ff\u2070-\u209f\u2190-\u22ff]+$/;
const UNDERSCORE_MATH_CONTEXT = /[0-9=+\-*/<>\u2264\u2265]/u;
const SUBSCRIPT_REFERENCE =
  /(?:^|[^A-Za-z0-9])(?:[A-Za-z]|[\u0370-\u03ff])_(?:[A-Za-z0-9{]|$)/u;
const TEXT_COMMAND_OPEN = /\\(?:text|mathrm|mbox)\s*\{/g;
const MULTILINE_ENVIRONMENTS = new Set([
  "cases",
  "aligned",
  "alignedat",
  "gathered",
  "split",
  "array",
  "matrix",
  "smallmatrix",
  "pmatrix",
  "bmatrix",
  "Bmatrix",
  "vmatrix",
  "Vmatrix",
]);

/**
 * Remove textual payloads before deciding whether Chinese prose remains. The
 * surrounding math braces stay in place, so v_{\text{平均}} still looks like
 * the formula v_{}.
 */
function stripTextCommandBodies(input) {
  const value = String(input);
  let output = "";
  let cursor = 0;
  let match;
  TEXT_COMMAND_OPEN.lastIndex = 0;

  while ((match = TEXT_COMMAND_OPEN.exec(value)) !== null) {
    output += value.slice(cursor, match.index);
    let index = match.index + match[0].length;
    let depth = 1;
    while (index < value.length && depth > 0) {
      const character = value[index];
      if (character === "\\") {
        index += 2;
        continue;
      }
      if (character === "{") depth += 1;
      if (character === "}") depth -= 1;
      index += 1;
    }
    if (depth > 0) {
      output += value.slice(match.index);
      return output;
    }
    cursor = index;
  }

  output += value.slice(cursor);
  return output;
}

/**
 * Whether a delimiter body is math by content, not by its first character.
 * Numeric-only bodies are allowed for dollar delimiters, while escaped block
 * brackets keep rejecting citations such as \[1\].
 */
export function looksLikeMath(body, { allowNumeric = true } = {}) {
  const value = String(body ?? "").trim();
  if (!value) return false;
  const withoutText = stripTextCommandBodies(value).trim();
  if (CHINESE.test(withoutText)) return false;
  if (
    value.includes("_")
    && (UNDERSCORE_MATH_CONTEXT.test(value) || SUBSCRIPT_REFERENCE.test(value))
  ) return true;
  if ([...value].some((character) => MATH_CHARACTERS.has(character))) return true;
  if (DECIMAL.test(value)) return allowNumeric;
  // A number-only block bracket such as \[1\] is a citation. Pure Latin or
  // mathematical symbols such as x, B, π and ∞ are formulas.
  return PURE_SYMBOL.test(value);
}

/**
 * Normalize the two escape-delimited forms emitted by AI models to dollar
 * delimiters. Existing dollar forms pass through unchanged. An unmatched
 * opener is deliberately left alone, so truncated model output cannot swallow
 * the rest of the answer.
 */
export function normalizeLatex(input) {
  return String(input ?? "")
    .replace(/\\\[([\s\S]+?)\\\]/g, (match, body) =>
      looksLikeMath(body, { allowNumeric: false }) ? `$$${body}$$` : `[${body}]`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (match, body) =>
      `$${body}$`);
}

function dollarFormula(part) {
  if (part.length > 4 && part.startsWith("$$") && part.endsWith("$$")) {
    return {
      type: "formula",
      display: true,
      value: part,
      tex: part.slice(2, -2),
    };
  }
  if (part.length > 2 && part.startsWith("$") && part.endsWith("$")) {
    const tex = part.slice(1, -1);
    if (!looksLikeMath(tex)) return null;
    return {
      type: "formula",
      display: false,
      value: part,
      tex,
    };
  }
  return null;
}

/**
 * Whether the delimiter at index is escaped by an odd number of backslashes.
 */
function isEscaped(input, index) {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && input[cursor] === "\\"; cursor -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function dollarFormulaBodies(value) {
  const text = String(value || "");
  const bodies = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] !== "$" || isEscaped(text, index)) {
      index += 1;
      continue;
    }
    const width = text.slice(index, index + 2) === "$$" ? 2 : 1;
    let closing = index + width;
    while (
      closing < text.length
      && (text.slice(closing, closing + width) !== "$".repeat(width)
        || isEscaped(text, closing))
    ) {
      closing += 1;
    }
    if (closing >= text.length) break;
    bodies.push(text.slice(index + width, closing));
    index = closing + width;
  }
  return bodies;
}

/**
 * Detect escaped math delimiters nested inside dollar-delimited formulas.
 * This is intentionally checked before normalizeLatex() because that pass
 * converts the nested form into a second pair of dollars.
 */
export function mixedFormulaDelimiters(value) {
  const found = [];
  for (const body of dollarFormulaBodies(value)) {
    if (/(?<!\\)\\\([\s\S]*?\\\)/.test(body) && !found.includes("\\(...\\)")) {
      found.push("\\(...\\)");
    }
    if (/(?<!\\)\\\[[\s\S]*?\\\]/.test(body) && !found.includes("\\[...\\]")) {
      found.push("\\[...\\]");
    }
  }
  return found;
}

/**
 * Old imported rows may contain \dfrac inside a multiline environment. Its
 * display-style height can overlap adjacent rows, so downgrade it only in the
 * render copy. Standalone formulas and the source database stay unchanged.
 */
function downgradeMultilineFractions(tex) {
  const value = String(tex ?? "");
  const command = /\\(begin|end)\s*\{([^{}]+)\}|\\dfrac(?![A-Za-z])/g;
  let output = "";
  let cursor = 0;
  let multilineDepth = 0;
  let match;

  while ((match = command.exec(value)) !== null) {
    if (isEscaped(value, match.index)) continue;
    if (match[0] === "\\dfrac") {
      if (multilineDepth === 0) continue;
      output += `${value.slice(cursor, match.index)}\\frac`;
      cursor = match.index + match[0].length;
      continue;
    }
    if (!MULTILINE_ENVIRONMENTS.has(match[2])) continue;
    if (match[1] === "begin") {
      multilineDepth += 1;
    } else if (multilineDepth > 0) {
      multilineDepth -= 1;
    }
  }

  return output + value.slice(cursor);
}

function findInlineClosingDollar(input, start) {
  for (let index = start; index < input.length; index += 1) {
    if (input[index] !== "$" || isEscaped(input, index)) continue;
    if (input[index + 1] === "$") {
      index += 1;
      continue;
    }
    return index;
  }
  return -1;
}

function pushText(parts, value) {
  if (!value) return;
  const previous = parts[parts.length - 1];
  if (previous?.type === "text") {
    previous.value += value;
  } else {
    parts.push({ type: "text", value });
  }
}

/**
 * Split mixed text into literal/formula parts with a delimiter-aware scan.
 * Unmatched or non-math dollar pairs stay literal so raw source never leaks
 * out as a malformed formula.
 */
export function parseFormulaParts(input) {
  const source = normalizeLatex(input);
  const parts = [];
  let textStart = 0;
  let index = 0;

  while (index < source.length) {
    if (source[index] !== "$" || isEscaped(source, index)) {
      index += 1;
      continue;
    }

    if (textStart < index) pushText(parts, source.slice(textStart, index));

    if (source[index + 1] === "$") {
      const closing = source.indexOf("$$", index + 2);
      if (closing === -1) {
        index += 2;   // 未配对的 $$ 直接丢弃，不能当正文显示
        textStart = index;
        continue;
      }
      const token = source.slice(index, closing + 2);
      const formula = dollarFormula(token);
      if (formula) parts.push(formula);
      else pushText(parts, token);
      index = closing + 2;
      textStart = index;
      continue;
    }

    const closing = findInlineClosingDollar(source, index + 1);
    if (closing === -1) {
      index += 1;   // 未配对的 $ 直接丢弃，避免界面上出现孤立美元符
      textStart = index;
      continue;
    }
    const token = source.slice(index, closing + 1);
    const formula = dollarFormula(token);
    if (formula) parts.push(formula);
    else pushText(parts, token);
    index = closing + 1;
    textStart = index;
  }

  if (textStart < source.length) pushText(parts, source.slice(textStart));

  const merged = [];

  for (const part of parts) {
    const previous = merged[merged.length - 1];
    if (
      part.type === "text"
      && previous?.type === "formula"
      && !previous.display
    ) {
      const characters = Array.from(part.value);
      let punctuationStart = 0;
      while (punctuationStart < characters.length && /\s/u.test(characters[punctuationStart])) {
        punctuationStart += 1;
      }
      const punctuation = characters.slice(punctuationStart);
      let moved = "";
      while (punctuation.length && INLINE_TRAILING_PUNCTUATION.has(punctuation[0])) {
        moved += punctuation.shift();
      }
      if (moved) {
        merged[merged.length - 1] = {
          ...previous,
          trailingPunctuation: `${previous.trailingPunctuation || ""}${moved}`,
        };
        if (punctuation.length) {
          merged.push({ type: "text", value: punctuation.join("") });
        }
        continue;
      }
    }
    merged.push(part);
  }

  return merged;
}

export function formulaToken(token) {
  return dollarFormula(token);
}

function readBracedGroup(input, start) {
  let index = start;
  while (index < input.length && /\s/u.test(input[index])) index += 1;
  if (input[index] !== "{") return null;

  let depth = 1;
  const bodyStart = index + 1;
  index += 1;
  while (index < input.length && depth > 0) {
    if (input[index] === "\\") {
      index += 2;
      continue;
    }
    if (input[index] === "{") depth += 1;
    if (input[index] === "}") depth -= 1;
    index += 1;
  }
  if (depth > 0) return null;
  return { body: input.slice(bodyStart, index - 1), end: index };
}

/**
 * KaTeX rejects \tag in inline math. Preserve numeric labels as appended text
 * while removing tags and labels before rendering.
 */
export function sanitizeLatex(tex) {
  const value = String(tex ?? "").replace(
    /(\^|_|\\(?:sp|sb))\s*\{\s*\}/g,
    "",
  );
  const command = /\\(tag\*?|label)(?![A-Za-z])/g;
  let output = "";
  let suffix = "";
  let cursor = 0;
  let match;

  while ((match = command.exec(value)) !== null) {
    if (isEscaped(value, match.index)) continue;
    const group = readBracedGroup(value, match.index + match[0].length);
    if (!group) continue;
    output += value.slice(cursor, match.index);
    if (match[1] !== "label") {
      const label = group.body.trim();
      if (/^\d+$/.test(label)) suffix += `\\text{（${label}）}`;
    }
    cursor = group.end;
    command.lastIndex = group.end;
  }

  return `${output}${value.slice(cursor)}${suffix}`;
}

/**
 * AI-extracted solutions often omit the evaluation bar in expressions such as
 * t^{3/2}_{0}^{x^2}. TeX treats the second superscript as invalid, so restore
 * the implied bar before handing the fragment to KaTeX.
 */
function repairDoubleSuperscript(tex) {
  let output = "";
  let cursor = 0;
  let index = 0;

  while (index < tex.length) {
    if (!/[A-Za-z0-9]/u.test(tex[index])) {
      index += 1;
      continue;
    }
    const baseEnd = index + 1;
    let position = baseEnd;
    while (position < tex.length && /\s/u.test(tex[position])) position += 1;
    if (tex[position] !== "^") {
      index = baseEnd;
      continue;
    }

    const superscript = readBracedGroup(tex, position + 1);
    if (!superscript) {
      index = baseEnd;
      continue;
    }
    position = superscript.end;
    while (position < tex.length && /\s/u.test(tex[position])) position += 1;
    if (tex[position] !== "_") {
      index = baseEnd;
      continue;
    }

    const subscript = readBracedGroup(tex, position + 1);
    if (!subscript) {
      index = baseEnd;
      continue;
    }
    position = subscript.end;
    while (position < tex.length && /\s/u.test(tex[position])) position += 1;
    if (tex[position] !== "^") {
      index = baseEnd;
      continue;
    }

    const upperBound = readBracedGroup(tex, position + 1);
    if (!upperBound) {
      index = baseEnd;
      continue;
    }

    output += tex.slice(cursor, baseEnd);
    output += `^{${superscript.body}}\\left.\\right|_{${subscript.body}}^{${upperBound.body}}`;
    cursor = upperBound.end;
    index = upperBound.end;
  }

  return output + tex.slice(cursor);
}

export function renderLatex(tex, display) {
  const katexTex = repairDoubleSuperscript(
    sanitizeLatex(
      downgradeMultilineFractions(String(tex).replace(/\\mbox\s*\{/g, "\\text{")),
    ),
  );
  try {
    const html = katex.renderToString(katexTex, {
      displayMode: display,
      throwOnError: true,
      strict: false,
      output: "html",
    });
    if (html.includes("katex-error") || /<merror(?:\s|>)/i.test(html)) {
      throw new Error("KaTeX returned an error node");
    }
    return {
      ok: true,
      html,
    };
  } catch (error) {
    return { ok: false, html: "", error };
  }
}

function stripFormulaDelimiters(value) {
  const input = String(value ?? "");
  if (input.length >= 4 && input.startsWith("$$") && input.endsWith("$$")) {
    return input.slice(2, -2);
  }
  if (input.length >= 2 && input.startsWith("$") && input.endsWith("$")) {
    return input.slice(1, -1);
  }
  return input
    .replace(/^\\\(/, "")
    .replace(/\\\)$/, "");
}

const _GREEK = {alpha:"α",beta:"β",gamma:"γ",delta:"δ",Delta:"Δ",epsilon:"ε",varepsilon:"ε",theta:"θ",lambda:"λ",Lambda:"Λ",mu:"μ",nu:"ν",pi:"π",rho:"ρ",sigma:"σ",tau:"τ",phi:"φ",varphi:"φ",omega:"ω",Omega:"Ω",Sigma:"Σ",infty:"∞",pm:"±",mp:"∓",times:"×",cdot:"·",div:"÷",neq:"≠",le:"≤",leq:"≤",ge:"≥",geq:"≥",approx:"≈",equiv:"≡",prime:"′",ldots:"…",cdots:"⋯",to:"→",rightarrow:"→",Rightarrow:"⇒",in:"∈",forall:"∀",exists:"∃",partial:"∂",sum:"∑",int:"∫",sqrt:"√"};

const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const FALLBACK_FUNCTIONS = new Set([
  "arccos", "arcsin", "arctan", "arg", "cos", "cot", "coth", "csc",
  "deg", "det", "dim", "exp", "gcd", "hom", "inf", "ker", "lg", "lim",
  "liminf", "limsup", "ln", "log", "max", "min", "Pr", "sec", "sin",
  "sinh", "sup", "tan", "tanh",
]);

function readFallbackGroup(input, start, open = "{", close = "}") {
  let cursor = start;
  while (cursor < input.length && /\s/u.test(input[cursor])) cursor += 1;
  if (input[cursor] !== open) return null;

  let depth = 1;
  const bodyStart = cursor + 1;
  cursor += 1;
  while (cursor < input.length && depth > 0) {
    if (input[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (input[cursor] === open) depth += 1;
    if (input[cursor] === close) depth -= 1;
    cursor += 1;
  }
  if (depth > 0) return null;
  return { body: input.slice(bodyStart, cursor - 1), end: cursor };
}

function readFallbackArgument(input, start) {
  let cursor = start;
  while (cursor < input.length && /\s/u.test(input[cursor])) cursor += 1;
  if (cursor >= input.length) return null;
  if (input[cursor] === "{") {
    return readFallbackGroup(input, cursor);
  }
  if (input[cursor] === "\\") {
    const command = /^\\(?:[A-Za-z]+|.)/u.exec(input.slice(cursor));
    if (!command) return null;
    return { body: command[0], end: cursor + command[0].length };
  }
  return { body: input[cursor], end: cursor + 1 };
}

function toSuperscript(value) {
  if (!/^\d+$/.test(value)) return "";
  return Array.from(value, (digit) => SUPERSCRIPT_DIGITS[Number(digit)]).join("");
}

/**
 * Deterministic plain-text rendering for formulas KaTeX cannot parse.
 * Fractions and scripts stay structural instead of becoming unrelated tokens.
 */
function renderFallbackTex(tex) {
  const input = String(tex ?? "");
  let output = "";
  let cursor = 0;

  while (cursor < input.length) {
    const character = input[cursor];

    if (character === "\\") {
      const commandMatch = /^\\([A-Za-z]+|.)/u.exec(input.slice(cursor));
      if (!commandMatch) {
        cursor += 1;
        continue;
      }
      const command = commandMatch[1];
      cursor += commandMatch[0].length;

      if (command === "frac" || command === "dfrac" || command === "tfrac") {
        const numerator = readFallbackArgument(input, cursor);
        const denominator = numerator
          ? readFallbackArgument(input, numerator.end)
          : null;
        if (numerator && denominator) {
          output += `(${renderFallbackTex(numerator.body)})/(${renderFallbackTex(denominator.body)})`;
          cursor = denominator.end;
        }
        continue;
      }

      if (command === "sqrt") {
        let index = "";
        let position = cursor;
        while (position < input.length && /\s/u.test(input[position])) position += 1;
        if (input[position] === "[") {
          const optional = readFallbackGroup(input, position, "[", "]");
          if (optional) {
            index = renderFallbackTex(optional.body);
            position = optional.end;
          }
        }
        const radicand = readFallbackArgument(input, position);
        if (radicand) {
          output += `${index ? `${index}√` : "√"}(${renderFallbackTex(radicand.body)})`;
          cursor = radicand.end;
        }
        continue;
      }

      if (
        ["text", "textrm", "textnormal", "mathrm", "mathbf", "mathit",
          "mathsf", "mathtt", "operatorname", "overline", "underline",
          "bar", "vec", "hat"].includes(command)
      ) {
        const argument = readFallbackArgument(input, cursor);
        if (argument) {
          output += renderFallbackTex(argument.body);
          cursor = argument.end;
        }
        continue;
      }

      if (command === "begin" || command === "end") {
        const environment = readFallbackArgument(input, cursor);
        if (environment) {
          cursor = environment.end;
          if (command === "begin" && environment.body.trim() === "array") {
            const columnSpec = readFallbackArgument(input, cursor);
            if (columnSpec) cursor = columnSpec.end;
          }
        }
        continue;
      }
      if (["left", "right", "limits", "displaystyle", "textstyle"].includes(command)) {
        continue;
      }
      if ([",", ";", ":", "!", " ", "quad", "qquad"].includes(command)) {
        output += " ";
        continue;
      }
      if (command === "\\") {
        output += "\n";
        continue;
      }
      if (FALLBACK_FUNCTIONS.has(command)) {
        output += command;
        continue;
      }
      output += _GREEK[command] || command;
      continue;
    }

    if (character === "^" || character === "_") {
      const argument = readFallbackArgument(input, cursor + 1);
      if (!argument) {
        cursor += 1;
        continue;
      }
      const body = renderFallbackTex(argument.body).trim();
      cursor = argument.end;
      if (!body) continue;
      const superscript = character === "^" ? toSuperscript(body) : "";
      output += superscript || `${character}(${body})`;
      continue;
    }

    if (character === "{") {
      const group = readFallbackGroup(input, cursor);
      if (group) {
        output += renderFallbackTex(group.body);
        cursor = group.end;
        continue;
      }
    }

    if (character === "}" || character === "$") {
      cursor += 1;
      continue;
    }

    output += character;
    cursor += 1;
  }

  return output;
}

/** 兜底文本：保留上下标与常见符号，绝不把 r^{2} 抹成 "r 2"。 */
export function plainMathFallback(value) {
  const tex = stripFormulaDelimiters(String(value ?? ""));
  return renderFallbackTex(tex)
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

/**
 * Produces the exact value consumed by Formula.jsx. On total failure it returns
 * readable text without delimiters or LaTeX control characters.
 */
export function renderFormulaPart(part) {
  const rendered = renderLatex(part.tex, part.display);
  if (rendered.ok) return rendered;
  return { ...rendered, fallback: plainMathFallback(part.value) };
}
