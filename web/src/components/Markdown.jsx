import React from "react";
import Formula from "./Formula";
import { parseBlocks, tokenizeInline } from "../lib/markdown";
import { renderAiText } from "../lib/aiText";

export { parseBlocks, tokenizeInline } from "../lib/markdown";

function inline(text, prefix = "inline") {
  return tokenizeInline(text).map((token, index) => {
    const key = `${prefix}-${index}`;
    if (token.type === "formula") {
      return <Formula key={key} text={token.value} />;
    }
    if (token.type === "code") {
      return <code key={key} className="md-code">{token.value}</code>;
    }
    if (token.type === "strong") {
      return <strong key={key}>{inline(token.value, `${key}-strong`)}</strong>;
    }
    if (token.type === "em") {
      return <em key={key}>{inline(token.value, `${key}-em`)}</em>;
    }
    return <React.Fragment key={key}>{token.value}</React.Fragment>;
  });
}

function renderBlock(block, index) {
  const key = `${block.type}-${index}`;
  if (block.type === "paragraph") {
    return <p key={key}>{inline(block.text, key)}</p>;
  }
  if (block.type === "heading") {
    return (
      <div key={key} className={`md-heading md-h${block.level}`}>
        {inline(block.text, key)}
      </div>
    );
  }
  if (block.type === "quote") {
    return <blockquote key={key}>{inline(block.text, key)}</blockquote>;
  }
  if (block.type === "ul") {
    return (
      <ul key={key}>
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>{inline(item, `${key}-${itemIndex}`)}</li>
        ))}
      </ul>
    );
  }
  if (block.type === "ol") {
    return (
      <ol key={key} start={block.start}>
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>{inline(item, `${key}-${itemIndex}`)}</li>
        ))}
      </ol>
    );
  }
  if (block.type === "code") {
    return (
      <pre key={key} className="md-pre">
        <code data-lang={block.lang || undefined}>{block.text}</code>
      </pre>
    );
  }
  return <hr key={key} />;
}

export default function Markdown({ text, className = "" }) {
  // 所有 AI 文本先走统一归一化，再进入 Markdown/KaTeX。
  const prepared = renderAiText(text);
  const blocks = parseBlocks(prepared);
  if (blocks.length === 0) return null;
  return <div className={`md-body ${className}`.trim()}>{blocks.map(renderBlock)}</div>;
}
