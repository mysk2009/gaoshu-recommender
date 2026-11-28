import React from "react";
import katex from "katex";
import {
  FORMULA_OVERFLOW_STYLE,
  parseFormulaParts,
  plainMathFallback,
  renderLatex,
  sanitizeLatex,
} from "../lib/latex";
import { renderAiText } from "../lib/aiText";

export { SPLIT, normalizeLatex } from "../lib/latex";

const FALLBACK_STYLE = {
  display: "inline",
  maxWidth: "100%",
  overflowWrap: "anywhere",
  whiteSpace: "pre-wrap",
};
const IMAGE_PLACEHOLDER_RE = /\s*\[\?\]\s*[（(]\s*图见原卷\s*[）)]\s*/g;
const escapeHtml = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

export const stripImagePlaceholders = (text) =>
  String(text || "").replace(IMAGE_PLACEHOLDER_RE, "");

function FormulaPart({ part, block }) {
  if (part.type === "text") {
    return <span style={{ whiteSpace: "pre-wrap" }}>{part.value}</span>;
  }

  let rendered = renderLatex(part.tex, part.display);
  if (!rendered.ok) {
    try {
      rendered = {
        ok: true,
        html: katex.renderToString(sanitizeLatex(part.tex), {
          displayMode: part.display,
          throwOnError: false,
          strict: "ignore",
          output: "html",
        }),
      };
    } catch (error) {
      rendered = {
        ok: false,
        html: "",
        error,
        fallback: plainMathFallback(part.value),
      };
    }
  }
  if (!rendered.ok) {
    return (
      <span className="formula-fallback" style={FALLBACK_STYLE}>
        {rendered.fallback}{part.trailingPunctuation || ""}
      </span>
    );
  }

  if (part.display) {
    return (
      <span
        className="formula-display"
        style={{
          ...FORMULA_OVERFLOW_STYLE,
          display: "block",
          margin: "10px 0",
          textAlign: block ? "center" : "left",
        }}
        dangerouslySetInnerHTML={{ __html: rendered.html }}
      />
    );
  }

  return (
    <span
      className="formula-inline"
      style={{
        ...FORMULA_OVERFLOW_STYLE,
        display: "inline-block",
        maxWidth: "100%",
        whiteSpace: "nowrap",
        verticalAlign: "middle",
      }}
      dangerouslySetInnerHTML={{
        __html: `${rendered.html}${escapeHtml(part.trailingPunctuation || "")}`,
      }}
    />
  );
}

/** Render mixed text and all supported formula delimiters in one pass. */
export default function Formula({ text, className = "", block = false }) {
  // 题干、答案、解析和 AI 文本共用一个归一化入口，再切分公式。
  const parts = parseFormulaParts(renderAiText(stripImagePlaceholders(text)));
  return (
    <span className={`formula-host ${className}`.trim()}>
      {parts.map((part, index) => (
        <FormulaPart key={index} part={part} block={block} />
      ))}
    </span>
  );
}
