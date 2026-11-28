import { FORMULA_PATTERN_SOURCE, formulaToken, normalizeLatex } from "./latex.js";

const INLINE = new RegExp(
  `(\`[^\`\\n]+\`|${FORMULA_PATTERN_SOURCE}|\\*\\*[\\s\\S]+?\\*\\*|\\*[^*\\n]+\\*)`,
  "g",
);

const MATH_SLOT_OPEN = "\uE000";
const MATH_SLOT_CLOSE = "\uE001";

function protectDisplayMath(input) {
  const formulas = [];
  const source = String(input).replace(
    /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g,
    (match) => {
      const index = formulas.push(match) - 1;
      return `${MATH_SLOT_OPEN}${index}${MATH_SLOT_CLOSE}`;
    },
  );
  return { source, formulas };
}

function restoreMath(value, formulas) {
  return value.replace(
    /\uE000(\d+)\uE001/g,
    (match, index) => formulas[Number(index)] ?? match,
  );
}

function restoreBlockMath(blocks, formulas) {
  return blocks.map((block) => {
    const restored = { ...block };
    if (typeof restored.text === "string") {
      restored.text = restoreMath(restored.text, formulas);
    }
    if (Array.isArray(restored.items)) {
      restored.items = restored.items.map((item) => restoreMath(item, formulas));
    }
    return restored;
  });
}

function textToken(value) {
  return { type: "text", value };
}

/**
 * Tokenize Markdown inline formatting after normalizing LaTeX. This function
 * is pure so the acceptance script can verify the exact production pipeline.
 */
export function tokenizeInline(input) {
  const source = normalizeLatex(input);
  const pattern = new RegExp(INLINE.source, "g");
  const tokens = [];
  let last = 0;
  let match;

  while ((match = pattern.exec(source)) !== null) {
    if (match.index > last) tokens.push(textToken(source.slice(last, match.index)));
    const token = match[0];
    const formula = formulaToken(token);
    if (formula) {
      tokens.push(formula);
    } else if (token.startsWith("$")) {
      tokens.push(textToken(token));
    } else if (token.startsWith("`")) {
      tokens.push({ type: "code", value: token.slice(1, -1) });
    } else if (token.startsWith("**")) {
      tokens.push({
        type: "strong",
        value: token.slice(2, -2),
        children: tokenizeInline(token.slice(2, -2)),
      });
    } else {
      tokens.push({
        type: "em",
        value: token.slice(1, -1),
        children: tokenizeInline(token.slice(1, -1)),
      });
    }
    last = match.index + token.length;
  }

  if (last < source.length) tokens.push(textToken(source.slice(last)));
  return tokens;
}

function isHr(line) {
  return /^\s*---+\s*$/.test(line);
}

function isQuote(line) {
  return /^\s*>\s?/.test(line);
}

function unorderedItem(line) {
  const match = line.match(/^\s*[-*+]\s+(.+)$/);
  return match ? match[1] : null;
}

function orderedItem(line) {
  const match = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
  return match ? { start: Number(match[1]), text: match[2] } : null;
}

function heading(line) {
  const match = line.match(/^\s*(#{1,6})\s+(.+)$/);
  return match ? { level: match[1].length, text: match[2] } : null;
}

function parseNonCodeBlocks(input) {
  const lines = input.split("\n");
  const blocks = [];
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", text: paragraph.join("\n") });
      paragraph = [];
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    if (isHr(line)) {
      flushParagraph();
      blocks.push({ type: "hr" });
      continue;
    }
    const headingMatch = heading(line);
    if (headingMatch) {
      flushParagraph();
      blocks.push({ type: "heading", ...headingMatch });
      continue;
    }
    if (isQuote(line)) {
      flushParagraph();
      const quoted = [];
      while (index < lines.length && isQuote(lines[index])) {
        quoted.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      index -= 1;
      blocks.push({ type: "quote", text: quoted.join("\n") });
      continue;
    }
    const firstUnordered = unorderedItem(line);
    if (firstUnordered !== null) {
      flushParagraph();
      const items = [];
      while (index < lines.length) {
        const item = unorderedItem(lines[index]);
        if (item === null) break;
        items.push(item);
        index += 1;
      }
      index -= 1;
      blocks.push({ type: "ul", items });
      continue;
    }
    const firstOrdered = orderedItem(line);
    if (firstOrdered) {
      flushParagraph();
      const items = [];
      const { start } = firstOrdered;
      while (index < lines.length) {
        const item = orderedItem(lines[index]);
        if (!item) break;
        items.push(item.text);
        index += 1;
      }
      index -= 1;
      blocks.push({ type: "ol", start, items });
      continue;
    }
    paragraph.push(line);
  }

  flushParagraph();
  return blocks;
}

/**
 * Fenced code is extracted before normalizeLatex runs. Only the remaining text
 * segments are normalized, so dollar signs inside code stay literal.
 */
export function parseBlocks(input) {
  const source = String(input ?? "").replace(/\r\n?/g, "\n");
  if (!source) return [];

  const lines = source.split("\n");
  const blocks = [];
  let textLines = [];
  let fence = null;

  const flushText = () => {
    if (!textLines.length) return;
    const protectedMath = protectDisplayMath(textLines.join("\n"));
    const parsed = parseNonCodeBlocks(normalizeLatex(protectedMath.source));
    blocks.push(...restoreBlockMath(parsed, protectedMath.formulas));
    textLines = [];
  };

  for (const line of lines) {
    const fenceMark = line.match(/^\s*```([\w-]*)\s*$/);
    if (fenceMark) {
      if (fence) {
        blocks.push({ type: "code", lang: fence.lang, text: fence.lines.join("\n") });
        fence = null;
      } else {
        flushText();
        fence = { lang: fenceMark[1] || "", lines: [] };
      }
      continue;
    }
    if (fence) {
      fence.lines.push(line);
    } else {
      textLines.push(line);
    }
  }

  if (fence) {
    blocks.push({ type: "code", lang: fence.lang, text: fence.lines.join("\n") });
  }
  flushText();
  return blocks;
}
