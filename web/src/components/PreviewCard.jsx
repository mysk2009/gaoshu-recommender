import React, { memo } from "react";
import Formula from "./Formula";
import QuestionImages from "./QuestionImages";
import { mixedFormulaDelimiters, parseFormulaParts, renderLatex } from "../lib/latex";

export const PREVIEW_FIELDS = [
  { field: "stem", label: "题干" },
  { field: "answer", label: "答案" },
  { field: "solution", label: "解析" },
];

const TYPE_LABELS = {
  single: "选择",
  blank: "填空",
  calc: "计算",
  proof: "证明",
};
const CHINESE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
const UNWRAPPED_MATH_COMMAND = /\\[A-Za-z]+/;
const UNWRAPPED_MATH_SYMBOL = /[∫√∑∞→≤≥]/u;
const UNWRAPPED_MATH_SCRIPT =
  /[A-Za-z0-9\\)\]}]\s*[\^_]\s*(?=[A-Za-z0-9({])/u;

function unescapedDollarCount(value) {
  let count = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== "$") continue;
    let slashes = 0;
    for (let cursor = index - 1; cursor >= 0 && value[cursor] === "\\"; cursor -= 1) {
      slashes += 1;
    }
    if (slashes % 2 === 0) count += 1;
  }
  return count;
}

function outsideMathSegments(value) {
  const text = String(value || "");
  const segments = [];
  let start = 0;
  let inside = false;
  let index = 0;
  while (index < text.length) {
    if (text[index] !== "$") {
      index += 1;
      continue;
    }
    let slashes = 0;
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) {
      slashes += 1;
    }
    if (slashes % 2 === 1) {
      index += 1;
      continue;
    }
    if (!inside && start < index) segments.push(text.slice(start, index));
    const width = text.slice(index, index + 2) === "$$" ? 2 : 1;
    inside = !inside;
    index += width;
    start = index;
  }
  if (!inside && start < text.length) segments.push(text.slice(start));
  return segments;
}

export function hasUnwrappedMath(value) {
  return outsideMathSegments(value).some((segment) => (
    UNWRAPPED_MATH_COMMAND.test(segment)
    || UNWRAPPED_MATH_SYMBOL.test(segment)
    || UNWRAPPED_MATH_SCRIPT.test(segment)
  ));
}

export function fieldsWithUnwrappedMath(item) {
  return PREVIEW_FIELDS
    .filter(({ field }) => hasUnwrappedMath(fieldText(item, field)))
    .map(({ field }) => field);
}

export function normalizeSolution(value) {
  const values = Array.isArray(value)
    ? value
    : String(value || "").replace(/\r\n?/g, "\n").split("\n");
  return values.map((step) => String(step || "").trim()).filter(Boolean);
}

export function fieldText(item, field) {
  if (field === "solution") {
    return normalizeSolution(item?.solution ?? item?.check_texts?.solution).join("\n");
  }
  // check_texts 保留导入原文，渲染和编辑统一使用后端规范化后的字段。
  return String(item?.[field] ?? item?.check_texts?.[field] ?? "");
}

export function originalFieldText(item, field) {
  const texts = item?.check_texts || {};
  if (field === "solution") {
    return normalizeSolution(texts.solution ?? item?.solution).join("\n");
  }
  return String(texts[field] ?? item?.[field] ?? "");
}

function fieldFormulaIssues(label, field, value) {
  const text = String(value || "");
  const issues = [];
  const mixedDelimiters = mixedFormulaDelimiters(text);
  if (mixedDelimiters.length) {
    issues.push({
      field,
      label,
      raw: text,
      kind: "mixed-delimiters",
      error: `${label}里的 $...$ 又套了 ${mixedDelimiters.join("、")}。`
        + "两套公式定界符混用会让页面显示乱码；请只保留外层的 $...$。",
    });
  }
  if (hasUnwrappedMath(text)) {
    issues.push({
      field,
      label,
      raw: text,
      kind: "unwrapped",
      error: "公式未用 $ 包裹（可用 AI 修公式修）",
    });
  }
  const dollarCount = unescapedDollarCount(text);
  if (dollarCount % 2) {
    issues.push({
      field,
      label,
      raw: text,
      error: `公式 $ 未配对（${dollarCount} 个）`,
    });
  }
  for (const part of parseFormulaParts(text)) {
    if (part.type !== "formula") continue;
    const rendered = renderLatex(part.tex, part.display);
    if (!rendered.ok) {
      issues.push({
        field,
        label,
        raw: part.value,
        error: String(rendered.error?.message || "KaTeX 渲染失败"),
      });
      continue;
    }
    const withoutTextCommands = part.tex.replace(/\\text\s*\{[^{}]*\}/g, "");
    if (CHINESE.test(withoutTextCommands)) {
      issues.push({
        field,
        label,
        raw: part.value,
        error: "中文公式正文必须放进 \\text{}",
      });
    }
  }
  return issues;
}

export function formulaIssuesForItem(item) {
  return PREVIEW_FIELDS.flatMap(({ field, label }) =>
    fieldFormulaIssues(label, field, fieldText(item, field)));
}

export function formulaIssuesForField(item, field) {
  const meta = PREVIEW_FIELDS.find((entry) => entry.field === field);
  return meta ? fieldFormulaIssues(meta.label, field, fieldText(item, field)) : [];
}

function FormulaFailureRows({ issues }) {
  if (!issues.length) return null;
  return (
    <div className="preview-formula-errors">
      {issues.map((issue, index) => (
        <div
          className={`preview-formula-error${
            issue.kind === "unwrapped"
              ? " is-unwrapped"
              : issue.kind === "mixed-delimiters"
                ? " is-mixed"
                : ""
          }`}
          key={`${issue.field}-${index}`}
        >
          <span className="preview-formula-error-badge">
            {issue.kind === "unwrapped"
              ? "公式未用 $ 包裹"
              : issue.kind === "mixed-delimiters"
                ? "公式定界符混用"
                : "公式渲染失败"}
          </span>
          <code>{issue.raw}</code>
          <span className="preview-formula-error-detail">{issue.error}</span>
        </div>
      ))}
    </div>
  );
}

function isCorrectOption(answer, index, option) {
  const letter = "ABCD"[index] || String(index + 1);
  const source = String(answer || "").trim();
  if (!source) return false;
  const upper = source.toUpperCase();
  if (new RegExp(`(^|[^A-Z])${letter}([^A-Z]|$)`).test(upper)) return true;
  return source === String(option || "").trim();
}

function PreviewCard({
  item,
  fixed = false,
  fixMessage = "",
  onFieldChange,
}) {
  const fields = PREVIEW_FIELDS.map(({ field, label }) => ({
    field,
    label,
    text: fieldText(item, field),
    issues: formulaIssuesForField(item, field),
  }));
  const issueByField = Object.fromEntries(fields.map((entry) => [entry.field, entry.issues]));
  const hasUnwrapped = fieldsWithUnwrappedMath(item).length > 0;
  const solutionSteps = normalizeSolution(item.solution);
  const notes = Array.isArray(item.notes)
    ? item.notes.map((note) => String(note || "").trim()).filter(Boolean)
    : (item.notes ? [String(item.notes)] : []);
  const statusText = item.status === "pass" ? "通过" : item.status === "warn" ? "警告" : "驳回";
  const typeLabel = TYPE_LABELS[item.type] || item.type || "未分类";

  return (
    <section className="preview-card" data-preview-line={item.line}>
      <div className="preview-card-meta">
        <span className="preview-card-qid num">题号 {item.qid || "待生成"}</span>
        <span>题型 {typeLabel}</span>
        <span>难度 {item.level ?? 2}</span>
        <span>知识点 {item.kp_main || "待打标"}</span>
        <span className={`import-status is-${item.status}`}>{statusText}</span>
        {hasUnwrapped && (
          <span className="import-formula-badge import-formula-unwrapped-badge">
            公式未用 $ 包裹
          </span>
        )}
        {fixed && !formulaIssuesForItem(item).length && (
          <span className="preview-formula-fixed">已修复</span>
        )}
      </div>

      {notes.length > 0 && (
        <div className="dim xs preview-card-notes" style={{ marginBottom: 10 }}>
          {notes.join("；")}
        </div>
      )}

      <div className="preview-card-field">
        <div className="preview-card-label">题干</div>
        <div className="preview-card-render"><Formula text={fields[0].text} block /></div>
        <QuestionImages images={item.images} compact />
        <FormulaFailureRows issues={issueByField.stem} />
      </div>

      {item.type === "single" && (item.options || []).length > 0 && (
        <div className="preview-card-options">
          {item.options.map((option, index) => {
            const correct = isCorrectOption(fields[1].text, index, option);
            return (
              <div
                className={`preview-card-option${correct ? " is-correct" : ""}`}
                key={`${item.line}-option-${index}`}
              >
                <em>{"ABCD"[index] || index + 1}.</em>
                <span><Formula text={option} /></span>
                {correct && <strong>正确项</strong>}
              </div>
            );
          })}
        </div>
      )}

      <div className="preview-card-field">
        <div className="preview-card-label">答案</div>
        <div className="preview-card-render preview-card-answer"><Formula text={fields[1].text} /></div>
        <FormulaFailureRows issues={issueByField.answer} />
      </div>

      <div className="preview-card-field">
        <div className="preview-card-label">解析</div>
        {solutionSteps.length ? (
          <ol className="preview-card-solution">
            {solutionSteps.map((step, index) => (
              <li key={`${item.line}-solution-${index}`}>
                <em>{String(index + 1).padStart(2, "0")}</em>
                <span><Formula text={step} /></span>
              </li>
            ))}
          </ol>
        ) : (
          <div className="preview-card-empty">无解析</div>
        )}
        <FormulaFailureRows issues={issueByField.solution} />
      </div>

      {fixMessage && (
        <div className="preview-formula-fix-failed">AI 修复后仍失败：{fixMessage}</div>
      )}

      <div className="preview-card-editors">
        <div className="preview-card-label">校正导入内容（一行一步；修改后随 overrides 入库）</div>
        {fields.map(({ field, label, text }) => (
          <label className="preview-card-editor" key={field}>
            <span>{label}</span>
            <textarea
              className="textarea"
              rows={field === "solution" ? 4 : 2}
              value={text}
              onChange={(event) => onFieldChange?.(item.line, field, event.target.value)}
            />
          </label>
        ))}
      </div>
    </section>
  );
}

export default memo(PreviewCard);
