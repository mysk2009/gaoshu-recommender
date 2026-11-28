import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import * as api from "../lib/api";
import * as mybankApi from "../lib/mybankApi";
import { useApp } from "../App";
import { clearAdminToken, getAdminToken, getLlm, subscribeAdmin } from "../lib/store";
import { renderAiText } from "../lib/aiText";
import { parseFormulaParts, renderLatex } from "../lib/latex";
import {
  allImportLines,
  completeImportLines,
  defaultImportLines,
  importableLines,
  questionNotes,
  toggleImportLine,
} from "../lib/importSelection";
import AuthExpiredNotice from "../components/AuthExpiredNotice";
import KpCombobox from "../components/KpCombobox";
import PreviewCard, {
  fieldText,
  fieldsWithUnwrappedMath,
  formulaIssuesForField,
  formulaIssuesForItem,
  normalizeSolution,
  originalFieldText,
} from "../components/PreviewCard";

const ACCEPT = ".csv,.xlsx,.xlsm,.json,.jsonl,.txt,.md,.pdf";
const LEVELS = [0, 1, 2, 3, 4, 5];
const PREVIEW_PAGE_SIZE = 4;
const AI_BATCH_SIZE = 4;
const ANSWER_BATCH_SIZE = 10;
const SCAN_MAX_PAGES = 1000;
const SCAN_CHUNK_SIZE = 30;
const SCAN_DEFAULT_PAGES = 10;
const SCAN_FALLBACK_PAGE_SECONDS = 45;
const SCAN_ETA_MIN_RATIO = 0.8;
const SCAN_ETA_MAX_RATIO = 1.3;
const SCAN_JOB_STORAGE_KEY = "gs_scan_job";
const IMPORT_PREVIEW_STORAGE_KEY = "gs_import_preview";
const ACTIVE_SCAN_STATES = new Set(["running", "cancelling"]);
const AI_LABELS = {
  kp: "AI 标知识点",
  level: "AI 标难度",
  solution: "AI 生成解析",
  answer: "AI 补答案",
  latex: "AI 修公式",
};
const AI_CANCELLED = "AI_CANCELLED";

function readSessionJson(key) {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

function readLocalJson(key) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

function writeSessionJson(key, value) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    return false;
  }
}

function writeLocalJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    return false;
  }
}

function removeSessionValue(key) {
  try {
    window.sessionStorage.removeItem(key);
  } catch (error) {
    /* 私密模式下存储不可用时，页面内状态仍然可继续使用。 */
  }
}

function removeLocalValue(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (error) {
    /* 私密模式下存储不可用时，页面内状态仍然可继续使用。 */
  }
}

function storageKey(baseKey, mode) {
  return mode === "student" ? `${baseKey}:student` : baseKey;
}

function readPersistedImportState(mode = "teacher") {
  const scan = readSessionJson(storageKey(SCAN_JOB_STORAGE_KEY, mode));
  const previewStorageKey = storageKey(IMPORT_PREVIEW_STORAGE_KEY, mode);
  const savedPreview = readLocalJson(previewStorageKey)
    || readSessionJson(previewStorageKey);
  const token = String(
    savedPreview?.token
      || savedPreview?.preview?.token
      || savedPreview?.summary?.token
      || "",
  );
  return {
    scanJob: scan?.job || scan || null,
    scanScope: scan?.scope || null,
    previewSession: token
      ? {
        token,
        file: String(
          savedPreview?.file
            || savedPreview?.preview?.file
            || savedPreview?.summary?.file
            || "",
        ),
        createdAt: savedPreview?.createdAt
          || savedPreview?.preview?.createdAt
          || savedPreview?.preview?.created_at
          || "",
        counts: {
          pass: Number(
            savedPreview?.counts?.pass
              ?? savedPreview?.preview?.pass
              ?? savedPreview?.summary?.pass,
          ) || 0,
          reject: Number(
            savedPreview?.counts?.reject
              ?? savedPreview?.preview?.reject
              ?? savedPreview?.summary?.reject,
          ) || 0,
        },
      }
      : null,
  };
}

function storePreviewSession(preview, mode = "teacher") {
  const storageKeyValue = storageKey(IMPORT_PREVIEW_STORAGE_KEY, mode);
  if (!preview?.token) {
    removeLocalValue(storageKeyValue);
    return;
  }
  writeLocalJson(storageKeyValue, {
    token: String(preview.token),
    file: String(preview.file || ""),
    createdAt: String(preview.createdAt || preview.created_at || ""),
    counts: {
      pass: Number(preview.pass) || 0,
      reject: Number(preview.reject) || 0,
    },
  });
}

function previewCreatedAt(value) {
  const raw = value?.createdAt ?? value?.created_at;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return new Date(raw > 10 ** 12 ? raw : raw * 1000).toISOString();
  }
  const text = String(raw || "").trim();
  if (!text) return new Date().toISOString();
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    return new Date(seconds > 10 ** 12 ? seconds : seconds * 1000).toISOString();
  }
  return text;
}

function storeScanSession(job, scope, mode = "teacher") {
  const storageKeyValue = storageKey(SCAN_JOB_STORAGE_KEY, mode);
  if (!job?.job) {
    removeSessionValue(storageKeyValue);
    return;
  }
  writeSessionJson(storageKeyValue, {
    version: 1,
    job,
    scope: scope || null,
  });
}

function isValidLevel(value) {
  return value !== "" && value != null && LEVELS.includes(Number(value));
}

const TableFormula = memo(function TableFormula({ text }) {
  const renderedParts = useMemo(() => {
    try {
      return {
        parts: parseFormulaParts(renderAiText(String(text || ""))).map((part) => (
          part.type === "text"
            ? part
            : { ...part, rendered: renderLatex(part.tex, part.display) }
        )),
        error: "",
      };
    } catch (error) {
      return {
        parts: [],
        error: String(error?.message || error),
      };
    }
  }, [text]);

  if (renderedParts.error) {
    return (
      <span className="import-formula-fallback" title={renderedParts.error}>
        {String(text || "")}
      </span>
    );
  }

  return (
    <span className="import-formula-render">
      {renderedParts.parts.map((part, index) => {
        if (part.type === "text") {
          return <span key={index}>{part.value}</span>;
        }
        if (!part.rendered.ok) {
          return (
            <span
              className="import-formula-fallback"
              key={index}
              title={String(part.rendered.error?.message || "KaTeX 渲染失败")}
            >
              {part.value}
            </span>
          );
        }
        return (
          <React.Fragment key={index}>
            <span
              className={part.display ? "import-formula-display" : "import-formula-inline"}
              dangerouslySetInnerHTML={{ __html: part.rendered.html }}
            />
            {part.trailingPunctuation && <span>{part.trailingPunctuation}</span>}
          </React.Fragment>
        );
      })}
    </span>
  );
});

function aiFailureText(label, error) {
  const detail = String(error?.message || "").trim() || "请求失败";
  return `${label}失败：${detail}`;
}

function stripFormulaReason(value) {
  return String(value || "")
    .split("；")
    .map((part) => part.trim())
    .filter((part) => part && !(part.includes("公式") && (
      part.includes("未配对")
      || part.includes("公式失真")
      || part.includes("未用 $ 包裹")
    )))
    .join("；");
}

function actionableReason(value) {
  return stripFormulaReason(value)
    .split("；")
    .map((part) => part.trim())
    .filter((part) => part && !part.includes("知识点由 AI 标注："))
    .join("；");
}

function proofAnswerWarning(reason, type) {
  if (type !== "proof") return String(reason || "");
  return String(reason || "")
    .split("；")
    .map((part) => part.trim())
    .filter((part) => part && part !== "扫描件未识别到答案")
    .join("；");
}

function multilineReason(value) {
  return String(value || "")
    .split("；")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n");
}

function commitFailureRows(payload) {
  const rows = [];
  const seen = new Set();
  const append = (kind, entry) => {
    if (!entry || typeof entry !== "object") return;
    const index = entry.index ?? entry.line;
    const rawReason = String(entry.reason || "").trim()
      || (entry.missing?.length ? `缺少：${entry.missing.join("、")}` : "跳过");
    const alreadyNumbered = /^第\s*[^：:\s]+\s*行\s*[：:]/.test(rawReason);
    const reason = index == null || alreadyNumbered
      ? rawReason
      : `第 ${index} 行：${rawReason}`;
    const key = `${index}-${reason}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({
      key: `${kind}-${index}-${rows.length}`,
      kind,
      line: index,
      label: index == null ? "未入库" : `第 ${index} 行`,
      reason,
    });
  };
  for (const entry of Array.isArray(payload?.skipped) ? payload.skipped : []) {
    append("skipped", entry);
  }
  for (const entry of Array.isArray(payload?.failed) ? payload.failed : []) {
    append("failed", entry);
  }
  for (const entry of Array.isArray(payload?.rejects) ? payload.rejects : []) {
    append("rejected", entry);
  }
  if (!rows.length) {
    for (const [reason, count] of Object.entries(payload?.skipped_reasons || {})) {
      pushSummaryRow(rows, `${Number(count) || 0} 道`, reason);
    }
  }
  return rows;
}

function failureLineNumbers(rows) {
  const local = rows
    .map((row) => row.line)
    .filter((value) => value != null && value !== "");
  return [...new Set(local)]
    .sort((left, right) => {
      const leftNum = Number(left);
      const rightNum = Number(right);
      if (Number.isFinite(leftNum) && Number.isFinite(rightNum)) return leftNum - rightNum;
      return String(left).localeCompare(String(right), "zh-CN");
    });
}

function partialImportMessage(importedCount, rows) {
  const lines = failureLineNumbers(rows);
  const formulaCount = rows.filter((row) => (
    row.kind === "rejected"
    && /公式|KaTeX/.test(row.reason)
  )).length;
  if (formulaCount > 0 && formulaCount === lines.length) {
    return `已入库 ${importedCount} 道，${formulaCount} 道因公式问题没进（点查看）`;
  }
  if (formulaCount > 0) {
    return `已入库 ${importedCount} 道，其中 ${formulaCount} 道因公式问题没进（点查看）`;
  }
  if (!lines.length) {
    return `已入库 ${importedCount} 道，${rows.length} 个未入库项（点查看原因）`;
  }
  return `已入库 ${importedCount} 道，${lines.length} 道没进：第 ${lineList(lines)} 行（点查看原因）`;
}

async function copyPlainText(text) {
  const value = String(text || "");
  if (!value) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (e) {
    // 浏览器可能禁止无用户手势的剪贴板写入，继续走 textarea 兜底。
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch (e) {
    copied = false;
  }
  area.remove();
  return copied;
}

function pushSummaryRow(rows, label, reason) {
  const text = String(reason || "未入库").trim();
  if (rows.some((row) => row.reason === text)) return;
  rows.push({
    key: `summary-${rows.length}`,
    line: null,
    label: String(label || "未入库"),
    reason: text,
  });
}

function commitFailureState(payload, fallback) {
  const message = String(
    payload?.message || payload?.reason || fallback || "没有入库任何题目",
  ).trim();
  return {
    message,
    rows: commitFailureRows(payload),
  };
}

function lineList(lines) {
  return [...new Set(lines)]
    .sort((left, right) => Number(left) - Number(right))
    .join("、");
}

function latexRequestKey(line, field) {
  return `${line}:${field}`;
}

function latexFieldLabel(field) {
  return { stem: "题干", answer: "答案", solution: "解析" }[field] || field;
}

function latexFailureReason(entry, remainingIssues, fallback) {
  if (!entry) return "AI 未返回修复结果";
  if (!entry.ok) {
    return `模型修复失败：${String(entry.reason || fallback || "未提供原因")}`;
  }
  if (entry.changed === false) {
    return `模型返回 changed=false（认为内容本身有错，按规则不允许改）：${
      String(entry.reason || "未提供原因")
    }`;
  }
  if (remainingIssues.length) {
    return `KaTeX 仍解析失败：${String(
      remainingIssues[0]?.error || fallback || "公式仍无法渲染",
    )}`;
  }
  return "";
}

function scanPageSelection(startValue, endValue, totalPages) {
  const start = Number(startValue);
  const end = Number(endValue);
  const total = Number(totalPages) || 0;
  if (!Number.isInteger(start) || start < 1) {
    return { pages: 0, chunks: 0, estimateSeconds: 0, error: "起始页从 1 开始" };
  }
  if (!Number.isInteger(end) || end < 1) {
    return { pages: 0, chunks: 0, estimateSeconds: 0, error: "请输入结束页" };
  }
  if (total > 0 && (start > total || end > total)) {
    return { pages: 0, chunks: 0, estimateSeconds: 0, error: `最多 ${total} 页` };
  }
  if (end < start) {
    return {
      pages: 0,
      chunks: 0,
      estimateSeconds: 0,
      error: "结束页不能小于起始页",
    };
  }
  const pages = end - start + 1;
  if (pages > SCAN_MAX_PAGES) {
    return {
      pages: 0,
      chunks: 0,
      estimateSeconds: 0,
      error: "一次最多 1000 页，请分两次",
    };
  }
  return {
    pages,
    chunks: Math.ceil(pages / SCAN_CHUNK_SIZE),
    estimateSeconds: pages * SCAN_FALLBACK_PAGE_SECONDS,
    error: "",
  };
}

function scanEstimateCost(pageCount) {
  return `≈¥${(Number(pageCount || 0) * 0.02).toFixed(2)}`;
}

function formatScanElapsed(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  if (value < 60) return `${value} ${String.fromCharCode(0x79d2)}`;
  const minutes = Math.floor(value / 60);
  const remainder = value % 60;
  const minuteUnit = String.fromCharCode(0x5206);
  const secondUnit = String.fromCharCode(0x79d2);
  return remainder
    ? `${minutes} ${minuteUnit} ${remainder} ${secondUnit}`
    : `${minutes} ${minuteUnit}`;
}

function formatScanSpan(seconds) {
  const value = Math.max(1, Math.round(Number(seconds) || 0));
  if (value < 60) return `${value} 秒`;
  const totalMinutes = Math.floor(value / 60);
  const remainder = value % 60;
  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
  }
  return remainder ? `${totalMinutes} 分 ${remainder} 秒` : `${totalMinutes} 分钟`;
}

function formatScanRemaining(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  if (value < 60) return "马上就好";
  if (value >= 3600) {
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    return minutes ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
  }
  return `${Math.floor(value / 60)} 分钟`;
}

function scanEtaInfo(job) {
  const done = Math.max(0, Number(job?.pagesDone ?? job?.pages_done ?? job?.done) || 0);
  const total = Math.max(
    done,
    Number(job?.pagesTotal ?? job?.pages_total ?? job?.total) || done,
  );
  const measuredSeconds = Array.isArray(job?.perPageSeconds)
    ? job.perPageSeconds
      .map(Number)
      .filter((value) => Number.isFinite(value) && value > 0)
    : [];
  const measured = done >= 2 && measuredSeconds.length >= 2;
  const avgPageSeconds = measured
    ? measuredSeconds.reduce((sum, value) => sum + value, 0) / measuredSeconds.length
    : SCAN_FALLBACK_PAGE_SECONDS;
  const remainingSeconds = avgPageSeconds * Math.max(0, total - done);
  return {
    done,
    total,
    measured,
    avgPageSeconds,
    remainingSeconds,
    remainingMinSeconds: remainingSeconds * SCAN_ETA_MIN_RATIO,
    remainingMaxSeconds: remainingSeconds * SCAN_ETA_MAX_RATIO,
  };
}

function scanEtaText(job) {
  const eta = scanEtaInfo(job);
  if (eta.total > 0 && eta.done >= eta.total) {
    return `已转 ${eta.done}/${eta.total} 页，正在生成预览`;
  }
  if (!eta.measured) {
    return `已转 ${eta.done}/${eta.total} 页，估算中（按每页约 ${SCAN_FALLBACK_PAGE_SECONDS} 秒）`;
  }
  const remaining = formatScanRemaining(eta.remainingSeconds);
  const estimated = eta.remainingSeconds < 60
    ? remaining
    : `预计还需${eta.remainingSeconds >= 3600 ? "约 " : " "}${remaining}`;
  const range = `${formatScanSpan(eta.remainingMinSeconds)}–${formatScanSpan(eta.remainingMaxSeconds)}`;
  return `已转 ${eta.done}/${eta.total} 页，${estimated}（区间约 ${range}，每页约 ${Math.round(eta.avgPageSeconds)} 秒）`;
}

function formulaFields(item, kind = null) {
  return new Set(
    formulaIssuesForItem(item)
      .filter((issue) => (
        kind == null
        || (kind === "blocking" ? issue.kind !== "unwrapped" : issue.kind === kind)
      ))
      .map((issue) => issue.field),
  );
}

function formulaFieldCount(items, kind = null) {
  return items.reduce((total, item) => total + formulaFields(item, kind).size, 0);
}

function withCurrentStatus(item) {
  if (item.base_status === "reject") return { ...item, status: "reject" };
  const blockingFormulaIssue = formulaIssuesForField(item, "stem")
    .some((issue) => issue.kind !== "unwrapped");
  const status = !fieldText(item, "stem").trim() || blockingFormulaIssue
    ? "reject"
    : "pass";
  return { ...item, status };
}

function removeReasonParts(value, shouldRemove) {
  return String(value || "")
    .split("；")
    .map((part) => part.trim())
    .filter((part) => part && !shouldRemove(part))
    .join("；");
}

function withoutKnowledgeWarning(value) {
  return removeReasonParts(value, (part) => (
    part.startsWith("知识点")
    || part.startsWith("未匹配，建议新增")
    || part.startsWith("AI 标注失败")
    || part.startsWith("未配置 AI Key")
    || part.startsWith("需新增知识点")
  ));
}

function withoutDifficultyWarning(value) {
  return removeReasonParts(value, (part) => part.startsWith("难度「"));
}

function withoutSolutionWarning(value) {
  return removeReasonParts(value, (part) => (
    part === "扫描件未识别到解析"
    || part === "未识别到解析，可用 AI 补"
    || part === "解析为空"
    || part === "缺解析，可用 AI 补"
    || part === "AI 未确定解析"
    || part === "解析仍为空"
  ));
}

function withoutAnswerWarning(value) {
  return removeReasonParts(value, (part) => (
    part === "扫描件未识别到答案"
    || part === "未识别到答案，可用 AI 补"
    || part === "缺答案，可用 AI 补"
    || part.startsWith("AI 未能确定答案")
    || part.startsWith("AI 判定为证明题")
  ));
}

function withReasonStatus(item, reason) {
  const cleaned = proofAnswerWarning(stripFormulaReason(reason), item.type);
  return withCurrentStatus({
    ...item,
    reason: cleaned,
    base_reason: cleaned,
    base_status: item.base_status === "reject" ? "reject" : "pass",
    source_reason: cleaned,
  });
}

function summarizePreview(current, items) {
  return {
    ...current,
    items,
    need_new_count: items.filter(
      (item) => item.status !== "reject" && item.need_new,
    ).length,
    pass: items.filter((item) => item.status === "pass").length,
    warn: 0,
    reject: items.filter((item) => item.status === "reject").length,
  };
}

function mergeSyncedPreviewItems(items, result) {
  const synced = Array.isArray(result?.preview_items) ? result.preview_items : [];
  if (!synced.length) return items;
  const byLine = new Map(synced.map((item) => [String(item.line), item]));
  return items.map((item) => {
    const next = byLine.get(String(item.line));
    if (!next) return item;
    const status = next.status === "reject" ? "reject" : "pass";
    const reason = String(next.reason || "");
    return {
      ...item,
      ...next,
      status,
      base_status: status,
      base_reason: reason,
      source_reason: reason,
    };
  });
}

function itemWithFieldValue(item, field, value) {
  const text = String(value ?? "");
  const nextValue = field === "solution" ? normalizeSolution(text) : text;
  const nextReason = field === "solution" && nextValue.length
    ? withoutSolutionWarning(item.reason)
    : field === "answer" && nextValue.trim()
      ? withoutAnswerWarning(item.reason)
      : item.reason;
  const next = {
    ...item,
    [field]: nextValue,
    notes: Array.isArray(item.notes)
      ? item.notes.filter((note) => !(
        (field === "solution" && /未识别到解析|解析为空|缺解析/.test(String(note)))
        || (field === "answer" && /未识别到答案|AI 未能确定答案|AI 判定为证明题|缺答案/.test(String(note)))
      ))
      : item.notes,
    formula_unwrapped: fieldsWithUnwrappedMath({
      ...item,
      [field]: nextValue,
    }).length > 0,
    reason: nextReason,
    base_reason: nextReason,
    source_reason: nextReason,
    base_status: item.base_status === "reject" ? "reject" : "pass",
  };
  return withReasonStatus(next, nextReason);
}

function withAnswerResolutionNote(item, note) {
  const text = String(note || "").trim();
  const notes = (Array.isArray(item.notes) ? item.notes : [])
    .map((value) => String(value || "").trim())
    .filter((value) => (
      value
      && !/未识别到答案|AI 未能确定答案|AI 判定为证明题|缺答案/.test(value)
    ));
  if (text && !notes.includes(text)) notes.push(text);
  const cleanedReason = withoutAnswerWarning(item.reason);
  const reason = [cleanedReason, text].filter(Boolean).join("；");
  return withCurrentStatus({
    ...item,
    notes,
    reason,
    base_reason: reason,
    source_reason: reason,
    base_status: item.base_status === "reject" ? "reject" : "pass",
  });
}

function missingAnswerNote(reason) {
  const detail = String(reason || "").trim();
  if (!detail || detail.includes("AI 未能确定答案，请人工核对")) {
    return "AI 未能确定答案，请人工核对";
  }
  return `AI 未能确定答案，请人工核对：${detail}`;
}

function decoratePreview(data) {
  const allowed = new Set((data.kps || []).map((kp) => String(kp)));
  const items = (data.items || []).map((item) => {
    const rawSuggestion = item.ai_suggestion && typeof item.ai_suggestion === "object"
      ? item.ai_suggestion
      : (item.level_suggest == null
        ? null
        : {
          level: item.level_suggest,
          reason: item.level_reason || item.level_suggest_reason || "",
          confidence: item.level_confidence ?? item.confidence,
        });
    const suggestion = rawSuggestion && isValidLevel(rawSuggestion.level)
      ? { ...rawSuggestion, level: Number(rawSuggestion.level) }
      : null;
    const importedLevel = isValidLevel(item.level) ? Number(item.level) : null;
    const selectedLevel = suggestion ? suggestion.level : importedLevel;
    const visibleFields = {
      stem: fieldText(item, "stem"),
      answer: fieldText(item, "answer"),
      solution: fieldText(item, "solution"),
    };
    const originalFields = {
      stem: originalFieldText(item, "stem"),
      answer: originalFieldText(item, "answer"),
      solution: originalFieldText(item, "solution"),
    };
    const previewSolution = normalizeSolution(item.solution || visibleFields.solution);
    const originalSolution = normalizeSolution(originalFields.solution);
    if (item.status === "reject") {
      return withCurrentStatus({
        ...item,
        ...visibleFields,
        solution: previewSolution,
        preview_solution: [...previewSolution],
        preview_fields: { ...originalFields },
        base_status: "reject",
        base_reason: String(item.reason || ""),
        preview_level: importedLevel,
        level: selectedLevel,
        ai_suggestion: suggestion,
        ai_level_applied: Boolean(suggestion),
      });
    }
    const previewKp = allowed.has(String(item.kp_main || "")) ? String(item.kp_main) : "";
    const suggestKp = allowed.has(String(item.kp_suggest || ""))
      ? String(item.kp_suggest)
      : "";
    const markedNeedNew = Boolean(item.need_new) && !previewKp && !suggestKp;
    const baseReason = proofAnswerWarning(
      stripFormulaReason(item.reason),
      item.type,
    );
    const baseStatus = "pass";
    return withCurrentStatus({
      ...item,
      ...visibleFields,
      solution: previewSolution,
      preview_solution: [...originalSolution],
      preview_fields: { ...originalFields },
      base_status: baseStatus,
      base_reason: baseReason,
      reason: baseReason,
      notes: Array.isArray(item.notes)
        ? [...item.notes]
        : (item.notes ? [String(item.notes)] : []),
      source_reason: String(item.source_reason || item.reason || ""),
      preview_level: importedLevel,
      level: selectedLevel,
      ai_suggestion: suggestion,
      ai_level_applied: Boolean(suggestion),
      kp_main: previewKp || suggestKp,
      preview_kp_main: previewKp,
      kp_suggest: suggestKp,
      kp_suggest_reason: String(item.kp_suggest_reason || ""),
      need_new: markedNeedNew,
      ai_need_new: markedNeedNew,
    });
  });
  return {
    ...data,
    items,
    need_new_count: Number(data.need_new_count) || 0,
    pass: items.filter((item) => item.status === "pass").length,
    warn: 0,
    reject: items.filter((item) => item.status === "reject").length,
  };
}

export default function AdminImport({ mode = "teacher", onDone, onClose }) {
  const { toast, authExpired, user } = useApp();
  const isStudentMode = mode === "student";
  // 老师只有「导入 / 审批 / 改自己班的题库」三项权限；
  // 改管理员口令、建教师账号属于管理员专属，老师看不到。
  const isTeacherView = user?.role === "teacher";
  const nav = useNavigate();
  const exitAdmin = () => {
    clearAdminToken();
    setToken("");
    toast("已退出管理员");
      nav("/bank");
  };
  const exitImport = () => {
    if (isStudentMode) {
      if (onClose) onClose();
      else nav("/bank");
      return;
    }
    if (isTeacherView) {
      nav("/teacher");
      return;
    }
    exitAdmin();
  };
  const finishImport = () => {
    if (isStudentMode) {
      if (onClose) onClose();
      else nav("/bank");
      return;
    }
      nav("/bank");
  };
  const exitLabel = isStudentMode
    ? "返回我的题库"
    : isTeacherView
      ? "返回教师页"
      : "退出管理员";
  const exitButton = () => (
    <button type="button" className="btn btn-sm btn-primary" onClick={exitImport}>
      {exitLabel}
    </button>
  );
  const [token, setToken] = useState(getAdminToken());
  const adminUnlocked = Boolean(token.trim());
  const canOperate = Boolean(token.trim()) || Boolean(
    user?.token && (isTeacherView || isStudentMode),
  );
  const persistedRef = useRef(null);
  if (persistedRef.current == null) {
    persistedRef.current = readPersistedImportState(mode);
  }
  const persisted = persistedRef.current;
  const restoredScanActive = ACTIVE_SCAN_STATES.has(persisted.scanJob?.state);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(restoredScanActive);
  const [preview, setPreview] = useState(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [selectedLines, setSelectedLines] = useState([]);
  const [aiScope, setAiScope] = useState("all");
  const [expandedLines, setExpandedLines] = useState([]);
  const [fixedFormulaLines, setFixedFormulaLines] = useState([]);
  const [latexFixMessages, setLatexFixMessages] = useState({});
  const [latexFailedRequests, setLatexFailedRequests] = useState([]);
  const [solutionErrors, setSolutionErrors] = useState({});
  const [answerErrors, setAnswerErrors] = useState({});
  const [commitInfo, setCommitInfo] = useState(null);
  const [commitFailure, setCommitFailure] = useState(null);
  const [exporting, setExporting] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMode, setAiMode] = useState("");
  const [aiProgress, setAiProgress] = useState({ done: 0, total: 0 });
  const [aiError, setAiError] = useState("");
  const [aiSummary, setAiSummary] = useState("");
  const [aiCard, setAiCard] = useState(null);
  const [aiCancelled, setAiCancelled] = useState(false);
  const [aiRowErrors, setAiRowErrors] = useState({});
  const [err, setErr] = useState("");
  const [errExpired, setErrExpired] = useState(false);
  const [lastFile, setLastFile] = useState(null);
  const fileRef = useRef(null);
  const previewTimerRef = useRef(null);
  const previewSaveTimerRef = useRef(null);
  const aiCardStartedRef = useRef(0);
  const aiCardRunRef = useRef(0);
  const aiCancelRef = useRef(false);
  const [previewIsPdf, setPreviewIsPdf] = useState(false);
  const [previewWait, setPreviewWait] = useState(0);
  const [scanOffer, setScanOffer] = useState(null);
  const [scanStartPage, setScanStartPage] = useState(
    String(persisted.scanScope?.start || "1"),
  );
  const [scanEndPage, setScanEndPage] = useState(
    String(persisted.scanScope?.end || SCAN_DEFAULT_PAGES),
  );
  const [scanRangeError, setScanRangeError] = useState("");
  const [scanPageNotice, setScanPageNotice] = useState("");
  const [scanJob, setScanJob] = useState(persisted.scanJob);
  const [scanResumed, setScanResumed] = useState(restoredScanActive);
  const [scanError, setScanError] = useState("");
  const [scanResultNotice, setScanResultNotice] = useState(null);
  const [previewRestoreSession, setPreviewRestoreSession] = useState(
    persisted.previewSession,
  );
  const [previewRestoring, setPreviewRestoring] = useState(
    Boolean(persisted.previewSession?.token),
  );
  const [previewRecovery, setPreviewRecovery] = useState(null);
  const [previewReloading, setPreviewReloading] = useState(false);
  const previewRestoreStartedRef = useRef(false);
  const scanPollTimerRef = useRef(null);
  const resumePollStartedRef = useRef(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreMenuRef = useRef(null);
  const [aiToolsOpen, setAiToolsOpen] = useState(false);
  const aiToolsRef = useRef(null);
  const requireOperationAccess = () => {
    if (canOperate) return true;
    setErr("请先登录或输入管理员口令");
    return false;
  };

  useEffect(() => subscribeAdmin(() => setToken(getAdminToken())), []);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const closeOnOutsidePointer = (event) => {
      if (!moreMenuRef.current?.contains(event.target)) setMoreOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [moreOpen]);

  useEffect(() => {
    if (!aiToolsOpen) return undefined;
    const closeOnOutsidePointer = (event) => {
      if (!aiToolsRef.current?.contains(event.target)) setAiToolsOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setAiToolsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [aiToolsOpen]);

  const clearScanPoll = () => {
    if (scanPollTimerRef.current) {
      window.clearTimeout(scanPollTimerRef.current);
      scanPollTimerRef.current = null;
    }
  };

  const startPreviewWaitTimer = (startedAt = Date.now()) => {
    if (previewTimerRef.current) {
      window.clearInterval(previewTimerRef.current);
    }
    const initialElapsed = Math.max(0, Date.now() - startedAt);
    const tickStartedAt = Date.now();
    const updateWait = () => {
      setPreviewWait(Math.floor(
        (initialElapsed + Date.now() - tickStartedAt) / 1000,
      ));
    };
    updateWait();
    previewTimerRef.current = window.setInterval(updateWait, 1000);
  };

  const stopPreviewWaitTimer = () => {
    if (previewTimerRef.current) {
      window.clearInterval(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    setPreviewWait(0);
  };

  useEffect(() => {
    if (preview) storePreviewSession(preview, mode);
  }, [preview, mode]);

  useEffect(() => {
    storeScanSession(
      scanJob,
      scanStartPage || scanEndPage
        ? { start: scanStartPage, end: scanEndPage }
        : null,
      mode,
    );
  }, [scanJob, scanStartPage, scanEndPage, mode]);

  const applyPreviewReport = (result) => {
    const report = decoratePreview({
      ...result,
      createdAt: previewCreatedAt(result),
    });
    setPreview(report);
    setPreviewRestoreSession(null);
    setPreviewRestoring(false);
    setPreviewRecovery(null);
    setPreviewReloading(false);
    setPreviewPage(1);
    setSelectedLines(defaultImportLines(report.items));
    setAiScope("all");
    setExpandedLines([]);
    setFixedFormulaLines([]);
    setLatexFixMessages({});
    setLatexFailedRequests([]);
    setSolutionErrors({});
    setAnswerErrors({});
    setCommitInfo(null);
    setCommitFailure(null);
    setAiProgress({ done: 0, total: 0 });
    setAiMode("");
    setAiError("");
    setAiSummary("");
    setAiCard(null);
    setAiCancelled(false);
    setAiToolsOpen(false);
    setAiRowErrors({});
    setErr("");
    setErrExpired(false);
    toast(`预检完成：${report.pass} 道可入库，${report.reject} 道需修正`);
    return report;
  };

  const applyCommittedPreview = (result) => {
    const storageKeyValue = storageKey(IMPORT_PREVIEW_STORAGE_KEY, mode);
    if (!Object.prototype.hasOwnProperty.call(result, "remaining_items")) {
      setPreview((current) => (current ? { ...current, token: null } : current));
      removeLocalValue(storageKeyValue);
      return;
    }

    const remainingToken = String(result.remaining_token || "").trim();
    const incomingItems = Array.isArray(result.remaining_items)
      ? result.remaining_items
      : [];
    const currentByLine = new Map(
      (preview?.items || []).map((item) => [String(item.line), item]),
    );
    const remainingItems = incomingItems.map((item) => (
      currentByLine.get(String(item.line)) || item
    ));

    if (!remainingToken || !remainingItems.length) {
      setPreview((current) => (current ? {
        ...current,
        items: [],
        token: null,
        pass: 0,
        reject: 0,
        need_new_count: 0,
      } : current));
      setSelectedLines([]);
      setPreviewPage(1);
      removeLocalValue(storageKeyValue);
      return;
    }

    const nextPreview = summarizePreview(
      { ...preview, token: remainingToken },
      remainingItems,
    );
    setPreview(nextPreview);
    storePreviewSession(nextPreview, mode);
    setSelectedLines(defaultImportLines(remainingItems));
    setPreviewPage(1);
    setExpandedLines([]);
    setFixedFormulaLines([]);
    setLatexFixMessages({});
    setLatexFailedRequests([]);
    setSolutionErrors({});
    setAnswerErrors({});
    setAiProgress({ done: 0, total: 0 });
    setAiMode("");
    setAiError("");
    setAiSummary("");
    setAiCard(null);
    setAiCancelled(false);
    setAiRowErrors({});
  };

  const fetchImportPreview = (file, llm, isPdf) => {
    if (!isStudentMode) {
      return isPdf
        ? api.adminImportPdfPreview(file, token.trim(), llm)
        : api.adminImportPreview(file, token.trim(), llm);
    }
    return isPdf
      ? mybankApi.mybankImportPdfPreview(file, llm)
      : mybankApi.mybankImportPreview(file, llm);
  };

  const fetchImportPreviewByToken = (previewToken) => (
    isStudentMode
      ? mybankApi.mybankImportPreviewByToken(previewToken)
      : api.adminImportPreviewByToken(previewToken, token.trim())
  );

  const reloadImportPreviewByToken = (previewToken) => (
    isStudentMode
      ? mybankApi.mybankReloadImportPreview(previewToken)
      : api.adminReloadImportPreview(previewToken, token.trim())
  );

  const saveImportPreview = (previewToken, items, needNewCount) => (
    isStudentMode
      ? mybankApi.mybankSaveImportPreview(previewToken, {
        items,
        need_new_count: needNewCount,
      })
      : api.adminSaveImportPreview(
        previewToken,
        { items, need_new_count: needNewCount },
        token.trim(),
      )
  );

  const registerPreviewFailure = (error, tokenValue = "", fileValue = "") => {
    const code = String(error?.code || "");
    const targetToken = String(
      tokenValue || preview?.token || previewRestoreSession?.token || "",
    ).trim();
    if (code === "preview_expired" && targetToken) {
      setPreviewRecovery({
        token: targetToken,
        file: String(fileValue || preview?.file || previewRestoreSession?.file || ""),
      });
      return true;
    }
    if (code === "preview_missing" || code === "preview_used") {
      setPreviewRecovery(null);
      setPreview((current) => (
        current && (!targetToken || current.token === targetToken)
          ? { ...current, token: null }
          : current
      ));
      setPreviewRestoreSession(null);
      removeLocalValue(storageKey(IMPORT_PREVIEW_STORAGE_KEY, mode));
      return true;
    }
    return false;
  };

  useEffect(() => {
    const session = persisted.previewSession;
    if (!session?.token || preview || previewRestoreStartedRef.current) return undefined;
    if (!canOperate) {
      setPreviewRestoring(false);
      return undefined;
    }

    previewRestoreStartedRef.current = true;
    let cancelled = false;
    let completed = false;
    setPreviewRestoring(true);
    setErr("");
    setErrExpired(false);
    fetchImportPreviewByToken(session.token)
      .then((result) => {
        if (cancelled) return;
        completed = true;
        applyPreviewReport(result);
        toast("已恢复上次的预览");
      })
      .catch((error) => {
        if (cancelled) return;
        completed = true;
        const previewFailure = registerPreviewFailure(
          error,
          session.token,
          session.file,
        );
        if (error?.code === "preview_expired") {
          setPreviewRestoreSession(session);
        } else if (!previewFailure) {
          const storageKeyValue = storageKey(IMPORT_PREVIEW_STORAGE_KEY, mode);
          removeLocalValue(storageKeyValue);
          removeSessionValue(storageKeyValue);
          setPreview(null);
          setPreviewRestoreSession(null);
        }
        setPreviewRestoring(false);
        const message = String(error?.message || "").trim()
          || "预览无法恢复，请重新导入文件";
        setErr(message);
        setErrExpired(api.isAuthExpired(error));
        toast(message);
      });
    return () => {
      cancelled = true;
      if (!completed) previewRestoreStartedRef.current = false;
    };
  }, [canOperate, mode]);

  useEffect(() => {
    if (!preview?.token || previewRestoring) return undefined;
    if (previewSaveTimerRef.current) {
      window.clearTimeout(previewSaveTimerRef.current);
    }
    const previewToken = preview.token;
    const items = preview.items;
    const needNewCount = Number(preview.need_new_count) || 0;
    previewSaveTimerRef.current = window.setTimeout(() => {
      previewSaveTimerRef.current = null;
      saveImportPreview(previewToken, items, needNewCount).catch(() => {
        /* 预览失效时，commit / 下一次恢复会给出明确提示。 */
      });
    }, 400);
    return () => {
      if (previewSaveTimerRef.current) {
        window.clearTimeout(previewSaveTimerRef.current);
        previewSaveTimerRef.current = null;
      }
    };
  }, [preview, previewRestoring, mode]);

  const reloadExpiredPreview = async () => {
    const tokenToReload = String(
      previewRecovery?.token || preview?.token || previewRestoreSession?.token || "",
    ).trim();
    if (!tokenToReload) return;
    setPreviewReloading(true);
    setErr("");
    setErrExpired(false);
    try {
      const result = await reloadImportPreviewByToken(tokenToReload);
      applyPreviewReport(result);
    } catch (error) {
      const message = String(error?.message || "").trim()
        || "重新加载预览失败，请稍后再试";
      registerPreviewFailure(
        error,
        tokenToReload,
        previewRecovery?.file || preview?.file || previewRestoreSession?.file || "",
      );
      setErr(message);
      setErrExpired(api.isAuthExpired(error));
      toast(message);
    } finally {
      setPreviewReloading(false);
    }
  };

  const startImportScan = (file, llm, pages, limit) => (
    isStudentMode
      ? mybankApi.mybankImportScanPreview(file, llm, pages, limit)
      : api.adminImportScanPreview(file, token.trim(), llm, pages, limit)
  );

  const fetchImportScanStatus = (jobId) => (
    isStudentMode
      ? mybankApi.mybankImportScanStatus(jobId)
      : api.adminImportScanStatus(jobId, token.trim())
  );

  const generateImportSolutions = (items, llm) => (
    isStudentMode
      ? mybankApi.mybankSolutionGen(items, llm, preview?.token)
      : api.adminGenerateSolutions(items, token.trim(), llm, preview?.token)
  );

  const fillImportAnswers = (items, llm) => (
    isStudentMode
      ? mybankApi.mybankFillAnswers(items, llm, preview?.token)
      : api.adminFillAnswers(items, token.trim(), llm, preview?.token)
  );

  const fixImportLatex = (items, llm) => (
    isStudentMode
      ? mybankApi.mybankLatexFix(items, llm, preview?.token)
      : api.adminFixLatex(items, token.trim(), llm, preview?.token)
  );

  const tagImportKnowledgePoints = (items, llm) => (
    isStudentMode
      ? mybankApi.mybankAutokp(items, llm, preview?.token)
      : api.adminAutokp(items, token.trim(), llm, preview?.token)
  );

  const tagImportDifficulty = (items, llm) => (
    isStudentMode
      ? mybankApi.mybankAutolevel(items, llm, preview?.token)
      : api.adminAutolevel(items, token.trim(), llm, preview?.token)
  );

  const pollScanJob = async (jobId) => {
    try {
      const status = await fetchImportScanStatus(jobId);
      setScanJob((current) => (current && current.job === jobId
        ? {
          ...current,
          state: status.state,
          done: Number(status.done) || 0,
          total: Number(status.total) || current.total,
          pagesDone: Number(status.pages_done ?? status.done) || 0,
          pagesTotal: Number(status.pages_total ?? status.total) || current.total,
          perPageSeconds: Array.isArray(status.per_page_seconds)
            ? status.per_page_seconds
            : [],
          avgPageSeconds: Number(status.avg_page_seconds) || SCAN_FALLBACK_PAGE_SECONDS,
          remainingSeconds: Number(status.remaining_seconds) || 0,
          remainingMinSeconds: Number(status.remaining_min_seconds) || 0,
          remainingMaxSeconds: Number(status.remaining_max_seconds) || 0,
          questions: Number(status.questions) || 0,
          cacheHits: Number(status.report?.cache_hits) || 0,
          verifyCalls: Number(status.verify_calls ?? status.report?.verify_calls) || 0,
          verifyFixes: Number(status.verify_fixes ?? status.report?.verify_fixes) || 0,
          verifyFailed: Number(status.verify_failed ?? status.report?.verify_failed) || 0,
          modelUsed: status.model_used
            || status.report?.model_used
            || current.modelUsed,
          pageErrors: status.page_errors || status.report?.page_errors || [],
          splitNotices: status.split_notices || status.report?.split_notices || [],
          elapsedSeconds: Number(status.elapsed_seconds) || 0,
          actualElapsedSeconds: Number(
            status.actual_elapsed_seconds ?? status.elapsed_seconds,
          ) || 0,
          actualAvgPageSeconds: Number(status.actual_avg_page_seconds) || 0,
        }
        : current));
      if (status.state === "running") {
        scanPollTimerRef.current = window.setTimeout(() => pollScanJob(jobId), 1200);
        return;
      }
      clearScanPoll();
      stopPreviewWaitTimer();
      setBusy(false);
      if ((status.state === "done" || status.state === "partial") && status.report) {
        setScanResumed(false);
        setScanResultNotice({
          state: status.state,
          pagesDone: Number(status.pages_done ?? status.done) || 0,
          actualElapsedSeconds: Number(
            status.actual_elapsed_seconds ?? status.elapsed_seconds,
          ) || 0,
          actualAvgPageSeconds: Number(status.actual_avg_page_seconds) || 0,
          modelUsed: status.model_used || status.report.model_used || "",
          pageErrors: status.page_errors || status.report.page_errors || [],
          splitNotices: status.split_notices || status.report.split_notices || [],
          verifyCalls: Number(status.verify_calls ?? status.report.verify_calls) || 0,
          verifyFixes: Number(status.verify_fixes ?? status.report.verify_fixes) || 0,
          verifyFailed: Number(status.verify_failed ?? status.report.verify_failed) || 0,
        });
        applyPreviewReport({
          ...status.report,
          token: status.token || status.report.token || "",
        });
        setScanJob(null);
        return;
      }
      const message = status.error
        || (status.state === "cancelled"
          ? "转录任务已取消"
          : status.state === "partial"
            ? "扫描件仅部分页转录成功"
            : "扫描件转录失败");
      setScanError(message);
      setScanResumed(false);
      setScanJob((current) => (current ? { ...current, state: status.state } : current));
    } catch (e) {
      clearScanPoll();
      setBusy(false);
      setScanResumed(false);
      stopPreviewWaitTimer();
      setScanError(e.message);
      setErr(e.message);
      setErrExpired(api.isAuthExpired(e));
      setScanJob((current) => (current ? { ...current, state: "failed" } : current));
    }
  };

  useEffect(() => {
    if (resumePollStartedRef.current || !restoredScanActive) return;
    if (!persisted.scanJob?.job || !canOperate) return;
    resumePollStartedRef.current = true;
    setBusy(true);
    setScanResumed(true);
    startPreviewWaitTimer(
      Number(persisted.scanJob?.startedAt) || Date.now(),
    );
    pollScanJob(persisted.scanJob.job);
  }, [canOperate, isStudentMode]);

  const startScanJob = async () => {
    if (!scanOffer?.file) return;
    const selection = scanPageSelection(
      scanStartPage,
      scanEndPage,
      scanOffer.pages,
    );
    if (selection.error) {
      setScanRangeError(selection.error);
      return;
    }
    const value = `${Number(scanStartPage)}-${Number(scanEndPage)}`;
    const llm = getLlm();
    if (!String(llm?.key || "").trim()) {
      setErr("先在设置里填写 AI Key，再转录扫描件");
      return;
    }
    clearScanPoll();
    setBusy(true);
    setScanResumed(false);
    startPreviewWaitTimer();
    setErr("");
    setScanError("");
    setScanRangeError("");
    setScanPageNotice("");
    setScanResultNotice(null);
    setLastFile(scanOffer.file);
    try {
      const started = await startImportScan(
        scanOffer.file,
        llm,
        value,
        SCAN_MAX_PAGES,
      );
      setScanOffer(null);
      setScanJob({
        job: started.job,
        state: "running",
        done: 0,
        total: Number(started.pages) || selection.pages,
        pagesDone: 0,
        pagesTotal: Number(started.pages) || selection.pages,
        perPageSeconds: [],
        avgPageSeconds: SCAN_FALLBACK_PAGE_SECONDS,
        remainingSeconds: (
          (Number(started.pages) || selection.pages) * SCAN_FALLBACK_PAGE_SECONDS
        ),
        remainingMinSeconds: 0,
        remainingMaxSeconds: 0,
        chunks: Number(started.chunks) || selection.chunks,
        questions: 0,
        cacheHits: 0,
        verifyCalls: 0,
        verifyFixes: 0,
        verifyFailed: 0,
        modelUsed: started.model_used || String(llm?.model || "").trim() || "服务端默认",
        pageErrors: [],
        splitNotices: [],
        startedAt: Date.now(),
        elapsedSeconds: 0,
        estimateSeconds: Number(started.estimate_seconds) || selection.estimateSeconds,
        estimateCost: started.estimate_cost || scanEstimateCost(selection.pages),
      });
      pollScanJob(started.job);
    } catch (e) {
      setBusy(false);
      stopPreviewWaitTimer();
      setErr(e.message);
      setErrExpired(api.isAuthExpired(e));
    }
  };

  const cancelScanJob = async () => {
    if (isStudentMode) return;
    const jobId = scanJob?.job;
    if (!jobId) return;
    const completedPages = Number(scanJob?.done) || 0;
    clearScanPoll();
    stopPreviewWaitTimer();
    setScanJob((current) => (current ? { ...current, state: "cancelling" } : current));
    try {
      await api.adminImportScanCancel(jobId, token.trim());
      setBusy(false);
      setScanResumed(false);
      setScanJob((current) => (current ? { ...current, state: "cancelled" } : current));
      setScanError(
        `已取消，已完成 ${completedPages} 页`
        + "（结果已缓存，下次同样范围不会重复扣费）",
      );
      toast("已取消扫描件转录");
    } catch (e) {
      setErr(e.message);
      setErrExpired(api.isAuthExpired(e));
    }
  };

  const doPreview = async (file) => {
    if (!file) return;
    if (busy || ACTIVE_SCAN_STATES.has(scanJob?.state)) {
      toast("当前任务还在进行，完成或取消后再换文件");
      return;
    }
    if (!requireOperationAccess()) return;
    const isPdf = /\.pdf$/i.test(file.name || "");
    clearScanPoll();
    stopPreviewWaitTimer();
    setScanOffer(null);
    setScanError("");
    setScanRangeError("");
    setScanPageNotice("");
    setScanJob(null);
    setScanResumed(false);
    setScanResultNotice(null);
    setBusy(true); setErr(""); setErrExpired(false); setLastFile(file);
    setPreviewRecovery(null);
    setPreviewReloading(false);
    setPreviewIsPdf(isPdf);
    // 任何文件都可能要等（PDF 要转录、表格要逐条用 AI 标知识点），一律显示等待秒数
    startPreviewWaitTimer();
    try {
      const llm = getLlm();
      const result = await fetchImportPreview(file, llm, isPdf);
      applyPreviewReport(result);
    } catch (e) {
      if (isPdf && e.code === "scan_pdf") {
        const totalPages = Number(e.pages) || 0;
        const defaultEnd = Math.min(SCAN_DEFAULT_PAGES, totalPages || SCAN_DEFAULT_PAGES);
        setScanOffer({ file, pages: totalPages });
        setScanStartPage("1");
        setScanEndPage(String(defaultEnd));
        setScanRangeError("");
        setScanPageNotice("");
        toast("检测到扫描件，请确认转录页范围");
        return;
      }
      setErr(e.message);
      setErrExpired(api.isAuthExpired(e));
    } finally {
      stopPreviewWaitTimer();
      setPreviewIsPdf(false);
      setBusy(false);
    }
  };

  const toggleLine = (line) => {
    setSelectedLines((current) => toggleImportLine(current, line));
  };

  const toggleExpanded = (line) => {
    setExpandedLines((current) => (
      current.includes(line) ? current.filter((value) => value !== line) : [...current, line]
    ));
  };

  const setItemField = useCallback((line, field, value) => {
    setFixedFormulaLines((current) => current.filter((value) => value !== line));
    setLatexFixMessages((current) => {
      if (!(line in current)) return current;
      const next = { ...current };
      delete next[line];
      return next;
    });
    setLatexFailedRequests((current) => (
      current.filter((entry) => entry.line !== line)
    ));
    if (field === "solution") {
      setSolutionErrors((current) => {
        if (!(line in current)) return current;
        const next = { ...current };
        delete next[line];
        return next;
      });
    }
    if (field === "answer") {
      setAnswerErrors((current) => {
        if (!(line in current)) return current;
        const next = { ...current };
        delete next[line];
        return next;
      });
    }
    setPreview((current) => {
      if (!current) return current;
      const items = current.items.map((item) => (
        item.line === line ? itemWithFieldValue(item, field, value) : item
      ));
      return summarizePreview(current, items);
    });
  }, []);

  const requireStudentAiKey = (label) => {
    if (!isStudentMode || Boolean(String(getLlm()?.key || "").trim())) return true;
    const message = `${label}需要先在「设置」→「AI 用的 Key」里填写 Key`;
    setAiError(message);
    toast(message);
    return false;
  };

  const generateSolutionsForLines = async (lineValues) => {
    if (!preview) return;
    if (!requireStudentAiKey("AI 生成解析")) return;
    setAiError(""); setAiRowErrors({}); setSolutionErrors({});
    const llm = getLlm();
    const wanted = new Set(lineValues);
    const candidates = preview.items.filter(
      (item) => wanted.has(item.line)
        && normalizeSolution(item.solution).length === 0,
    );
    if (!candidates.length) {
      toast("选中的题都已经有解析");
      return;
    }

    beginAiCard("solution", candidates.length);
    setAiBusy(true); setAiMode("solution"); setErr("");
    setAiProgress({ done: 0, total: candidates.length });
    let successCount = 0;
    let answerFilledCount = 0;
    let processed = 0;
    const failures = {};
    let items = preview.items;
    try {
      for (let start = 0; start < candidates.length; start += AI_BATCH_SIZE) {
        ensureAiActive();
        const batch = candidates.slice(start, start + AI_BATCH_SIZE);
        let result;
        try {
          result = await generateImportSolutions(
            batch.map((item) => ({
              line: item.line,
              stem: fieldText(item, "stem"),
              answer: fieldText(item, "answer"),
              kp_main: String(item.kp_main || ""),
              type: String(item.type || ""),
            })),
            llm,
          );
        } catch (batchError) {
          const reason = batchErrorMessage(batchError);
          for (const item of batch) failures[item.line] = reason;
          processed = Math.min(candidates.length, start + batch.length);
          setSolutionErrors({ ...failures });
          setAiProgress({ done: processed, total: candidates.length });
          advanceAiCard(processed, candidates.length);
          continue;
        }
        const results = Array.isArray(result.results) ? result.results : [];
        const byLine = new Map(results.map((entry) => [entry.line, entry]));
        const apiFailures = new Map(
          (Array.isArray(result.failed) ? result.failed : [])
            .filter((entry) => entry && typeof entry === "object")
            .map((entry) => [entry.line ?? entry.index, entry]),
        );
        items = items.map((item) => {
          const entry = byLine.get(item.line);
          if (!entry) {
            if (batch.some((candidate) => candidate.line === item.line)) {
              failures[item.line] = String(
                apiFailures.get(item.line)?.reason || "AI 未返回解析",
              );
            }
            return item;
          }
          if (!entry.ok) {
            failures[item.line] = String(entry.reason || "AI 未返回解析");
            return item;
          }
          const solution = normalizeSolution(entry.solution);
          if (!solution.length) {
            failures[item.line] = "AI 未返回解析";
            return item;
          }
          delete failures[item.line];
          successCount += 1;
          let updated = item;
          const generatedAnswer = String(entry.answer || "").trim();
          if (!String(item.answer || "").trim() && generatedAnswer) {
            updated = itemWithFieldValue(updated, "answer", generatedAnswer);
            answerFilledCount += 1;
          }
          return itemWithFieldValue(updated, "solution", solution.join("\n"));
        });
        setSolutionErrors({ ...failures });
        setPreview((current) => (current ? summarizePreview(current, items) : current));
        processed = Math.min(candidates.length, start + batch.length);
        setAiProgress({ done: processed, total: candidates.length });
        advanceAiCard(processed, candidates.length);
      }
      const failedCount = Object.keys(failures).length;
      if (failedCount) {
        setAiError(`AI 生成解析：成功 ${successCount} 条，失败 ${failedCount} 条`);
      }
      completeAiCard({
        mode: "solution",
        total: candidates.length,
        success: successCount,
        failed: failedCount,
        failure: Object.values(failures)[0] || "",
      });
      toast(failedCount
        ? `AI 生成解析完成，成功 ${successCount} 道，失败 ${failedCount} 道`
        : answerFilledCount > 0
          ? "已生成解析；答案已自动填入"
          : "已生成解析（这道题没有唯一答案）");
    } catch (e) {
      if (registerPreviewFailure(e, preview?.token, preview?.file)) {
        setErr(String(e?.message || "预览已失效").trim());
        setErrExpired(api.isAuthExpired(e));
      }
      setSolutionErrors({ ...failures });
      setPreview((current) => (current ? summarizePreview(current, items) : current));
      if (aiCancelRef.current || e?.code === AI_CANCELLED) {
        setAiSummary(
          `AI 生成解析已取消：已完成 ${processed}/${candidates.length}，`
          + `成功 ${successCount}，失败 ${Object.keys(failures).length}`,
        );
        completeAiCard({
          mode: "solution",
          total: candidates.length,
          done: processed,
          success: successCount,
          failed: Object.keys(failures).length,
          failure: Object.values(failures)[0] || "",
          cancelled: true,
        });
        toast(`已取消，保留已完成 ${successCount} 道解析`);
        return;
      }
      const message = aiFailureText("AI 生成解析", e);
      setAiError(message);
      completeAiCard({
        mode: "solution",
        total: candidates.length,
        done: processed,
        success: successCount,
        failed: Math.max(1, candidates.length - processed),
        failure: String(e?.message || "请求失败"),
        fatal: true,
      });
    } finally {
      setAiBusy(false);
      setAiMode("");
    }
  };

  const fillAnswersForLines = async (lineValues) => {
    if (!preview) return;
    if (!requireStudentAiKey("AI 补答案")) return;
    setAiError("");
    setAiRowErrors({});
    setAnswerErrors({});
    const llm = getLlm();
    const wanted = new Set(lineValues);
    const candidates = preview.items.filter(
      (item) => wanted.has(item.line)
        && !fieldText(item, "answer").trim(),
    );
    if (!candidates.length) {
      toast("选中的题没有空缺答案；已有答案不会改动");
      return;
    }

    beginAiCard("answer", candidates.length);
    setAiBusy(true);
    setAiMode("answer");
    setErr("");
    setAiProgress({ done: 0, total: candidates.length });
    let items = preview.items;
    let filledCount = 0;
    let noUniqueCount = 0;
    let processed = 0;
    const failures = {};
    try {
      for (let start = 0; start < candidates.length; start += ANSWER_BATCH_SIZE) {
        ensureAiActive();
        const batch = candidates.slice(start, start + ANSWER_BATCH_SIZE);
        const batchLines = new Set(batch.map((item) => String(item.line)));
        let result;
        try {
          result = await fillImportAnswers(
            batch.map((item) => ({
              line: item.line,
              stem: fieldText(item, "stem"),
              solution: fieldText(item, "solution"),
              answer: fieldText(item, "answer"),
              type: String(item.type || ""),
            })),
            llm,
          );
          items = mergeSyncedPreviewItems(items, result);
        } catch (batchError) {
          const reason = batchErrorMessage(batchError);
          for (const item of batch) {
            failures[item.line] = reason;
          }
          items = items.map((item) => (
            batchLines.has(String(item.line))
              ? withAnswerResolutionNote(
                item,
                missingAnswerNote(reason),
              )
              : item
          ));
          setAnswerErrors({ ...failures });
          setPreview((current) => (current ? summarizePreview(current, items) : current));
          processed = Math.min(candidates.length, start + batch.length);
          setAiProgress({ done: processed, total: candidates.length });
          advanceAiCard(processed, candidates.length);
          continue;
        }

        const results = Array.isArray(result?.results) ? result.results : [];
        const byLine = new Map(
          results
            .filter((entry) => entry && entry.line != null)
            .map((entry) => [String(entry.line), entry]),
        );
        items = items.map((item) => {
          if (!batchLines.has(String(item.line))) return item;
          const entry = byLine.get(String(item.line));
          const failedEntry = Array.isArray(result?.failed)
            ? result.failed.find(
              (failure) => String(failure?.line) === String(item.line),
            )
            : null;
          const reason = String(
            entry?.reason
              || failedEntry?.reason
              || "",
          ).trim();
          if (!entry || entry.status === "missing" || entry.ok === false) {
            failures[item.line] = reason || "AI 未返回这一行";
            return withAnswerResolutionNote(
              item,
              missingAnswerNote(reason),
            );
          }
          const generatedAnswer = String(entry.answer || "").trim();
          if (generatedAnswer) {
            delete failures[item.line];
            filledCount += 1;
            return itemWithFieldValue(item, "answer", generatedAnswer);
          }
          delete failures[item.line];
          noUniqueCount += 1;
          return withAnswerResolutionNote(
            item,
            `AI 判定为证明题，没有唯一答案${reason ? `：${reason}` : ""}`,
          );
        });
        setAnswerErrors({ ...failures });
        setPreview((current) => (current ? summarizePreview(current, items) : current));
        processed = Math.min(candidates.length, start + batch.length);
        setAiProgress({ done: processed, total: candidates.length });
        advanceAiCard(processed, candidates.length);
      }

      const failedCount = Object.keys(failures).length;
      if (failedCount) {
        setAiError(
          `AI 补答案：已补 ${filledCount} 道，${failedCount} 道未确定，请人工核对`,
        );
      }
      completeAiCard({
        mode: "answer",
        total: candidates.length,
        success: filledCount + noUniqueCount,
        failed: failedCount,
        failure: Object.values(failures)[0] || "",
      });
      const details = [];
      if (noUniqueCount) details.push(`${noUniqueCount} 道是证明题，没有唯一答案`);
      if (failedCount) details.push(`${failedCount} 道未确定，请人工核对`);
      toast(
        `已补 ${filledCount} 道答案${details.length ? `（${details.join("；")}）` : ""}`,
      );
    } catch (e) {
      if (registerPreviewFailure(e, preview?.token, preview?.file)) {
        setErr(String(e?.message || "预览已失效").trim());
        setErrExpired(api.isAuthExpired(e));
      }
      setAnswerErrors({ ...failures });
      setPreview((current) => (current ? summarizePreview(current, items) : current));
      if (aiCancelRef.current || e?.code === AI_CANCELLED) {
        setAiSummary(
          `AI 补答案已取消：已完成 ${processed}/${candidates.length}，`
          + `已补 ${filledCount} 道，未确定 ${Object.keys(failures).length} 道`,
        );
        completeAiCard({
          mode: "answer",
          total: candidates.length,
          done: processed,
          success: filledCount + noUniqueCount,
          failed: Object.keys(failures).length,
          failure: Object.values(failures)[0] || "",
          cancelled: true,
        });
        toast(`已取消，保留已完成 ${filledCount} 道答案`);
        return;
      }
      const message = aiFailureText("AI 补答案", e);
      setAiError(message);
      completeAiCard({
        mode: "answer",
        total: candidates.length,
        done: processed,
        success: filledCount + noUniqueCount,
        failed: Math.max(1, candidates.length - processed),
        failure: String(e?.message || "请求失败"),
        fatal: true,
      });
    } finally {
      setAiBusy(false);
      setAiMode("");
    }
  };

  const fixFormulaForLines = async (lineValues, { retryKeys = null } = {}) => {
    if (!preview) return;
    if (!requireStudentAiKey("AI 修公式")) return;
    setAiError(""); setAiRowErrors({});
    const selected = new Set(lineValues);
    const wantedKeys = retryKeys ? new Set(retryKeys) : null;
    const requestItems = [];
    for (const item of preview.items) {
      if (!selected.has(item.line)) continue;
      for (const field of ["stem", "answer", "solution"]) {
        if (wantedKeys && !wantedKeys.has(latexRequestKey(item.line, field))) continue;
        const issues = formulaIssuesForField(item, field);
        if (!issues.length) continue;
        requestItems.push({
          line: item.line,
          field,
          text: fieldText(item, field),
          error: issues.map((issue) => issue.error).join("\n"),
        });
      }
    }
    if (!requestItems.length) {
      toast("当前没有需要修复的公式问题");
      return;
    }
    const llm = getLlm();
    const failureRecords = Object.fromEntries(
      (retryKeys ? latexFailedRequests : [])
        .map((entry) => [latexRequestKey(entry.line, entry.field), entry])
        .filter(([key]) => wantedKeys?.has(key)),
    );
    let messages = {};
    const rebuildMessages = () => {
      messages = {};
      for (const entry of Object.values(failureRecords)) {
        messages[entry.line] = [
          messages[entry.line],
          entry.reason,
        ].filter(Boolean).join("；");
      }
      setLatexFixMessages({ ...messages });
      setLatexFailedRequests(Object.values(failureRecords));
    };
    if (!retryKeys) {
      setLatexFixMessages({});
      setLatexFailedRequests([]);
    }

    beginAiCard("latex", requestItems.length);
    setAiBusy(true); setAiMode("latex"); setErr("");
    setAiProgress({ done: 0, total: requestItems.length });
    let items = preview.items;
    let successCount = 0;
    let failedCount = 0;
    let processed = 0;
    try {
      for (let start = 0; start < requestItems.length; start += AI_BATCH_SIZE) {
        ensureAiActive();
        const batch = requestItems.slice(start, start + AI_BATCH_SIZE);
        let result;
        try {
          result = await fixImportLatex(batch, llm);
          items = mergeSyncedPreviewItems(items, result);
        } catch (batchError) {
          const reason = batchErrorMessage(batchError);
          for (const requestItem of batch) {
            const key = latexRequestKey(requestItem.line, requestItem.field);
            failureRecords[key] = {
              line: requestItem.line,
              field: requestItem.field,
              reason,
            };
            failedCount += 1;
          }
          processed = Math.min(requestItems.length, start + batch.length);
          rebuildMessages();
          setPreview((current) => (current ? summarizePreview(current, items) : current));
          setAiProgress({ done: processed, total: requestItems.length });
          advanceAiCard(processed, requestItems.length);
          continue;
        }
        const results = Array.isArray(result.results) ? result.results : [];
        const byKey = new Map(
          results.map((entry) => [`${entry.line}\0${entry.field}`, entry]),
        );
        for (const requestItem of batch) {
          const entry = byKey.get(`${requestItem.line}\0${requestItem.field}`);
          if (!entry || !entry.ok || typeof entry.text !== "string") {
            const key = latexRequestKey(requestItem.line, requestItem.field);
            failureRecords[key] = {
              line: requestItem.line,
              field: requestItem.field,
              reason: latexFailureReason(entry, [], "AI 未返回修复结果"),
            };
            continue;
          }
          items = items.map((item) => (
            item.line === requestItem.line
              ? itemWithFieldValue(item, requestItem.field, entry.text)
              : item
          ));
        }
        for (const requestItem of batch) {
          const key = latexRequestKey(requestItem.line, requestItem.field);
          const item = items.find((entry) => entry.line === requestItem.line);
          const remaining = item
            ? formulaIssuesForField(item, requestItem.field)
            : [];
          const entry = byKey.get(`${requestItem.line}\0${requestItem.field}`);
          const reason = latexFailureReason(entry, remaining, "仍有公式无法渲染");
          delete failureRecords[key];
          if (reason) {
            failedCount += 1;
            failureRecords[key] = {
              line: requestItem.line,
              field: requestItem.field,
              reason,
            };
          } else {
            successCount += 1;
          }
        }
        const fixed = [];
        const touchedLines = new Set(batch.map((item) => item.line));
        for (const line of touchedLines) {
          const item = items.find((entry) => entry.line === line);
          const lineHasFailure = Object.values(failureRecords)
            .some((entry) => entry.line === line);
          if (item && !formulaIssuesForItem(item).length && !lineHasFailure) {
            fixed.push(line);
          }
        }
        rebuildMessages();
        setFixedFormulaLines((current) => Array.from(new Set([...current, ...fixed])));
        setPreview((current) => (current ? summarizePreview(current, items) : current));
        processed = Math.min(requestItems.length, start + batch.length);
        setAiProgress({ done: processed, total: requestItems.length });
        advanceAiCard(processed, requestItems.length);
      }
      setLatexFailedRequests(Object.values(failureRecords));
      if (failedCount) {
        setAiError(`AI 修公式：成功 ${successCount} 条，失败 ${failedCount} 条`);
      }
      completeAiCard({
        mode: "latex",
        total: requestItems.length,
        success: successCount,
        failed: failedCount,
        failure: Object.values(failureRecords)[0]?.reason || "",
      });
      toast(failedCount
        ? `AI 修公式完成，成功 ${successCount} 条，失败 ${failedCount} 条`
        : "AI 修公式完成，公式已全部重新渲染");
    } catch (e) {
      if (registerPreviewFailure(e, preview?.token, preview?.file)) {
        setErr(String(e?.message || "预览已失效").trim());
        setErrExpired(api.isAuthExpired(e));
      }
      rebuildMessages();
      setPreview((current) => (current ? summarizePreview(current, items) : current));
      if (aiCancelRef.current || e?.code === AI_CANCELLED) {
        setAiSummary(
          `AI 修公式已取消：已完成 ${processed}/${requestItems.length}，`
          + `成功 ${successCount}，失败 ${failedCount}`,
        );
        completeAiCard({
          mode: "latex",
          total: requestItems.length,
          done: processed,
          success: successCount,
          failed: failedCount,
          failure: Object.values(failureRecords)[0]?.reason || "",
          cancelled: true,
        });
        toast(`已取消，保留已完成 ${successCount} 处公式修复`);
        return;
      }
      const message = aiFailureText("AI 修公式", e);
      setAiError(message);
      completeAiCard({
        mode: "latex",
        total: requestItems.length,
        done: processed,
        success: successCount,
        failed: Math.max(1, requestItems.length - processed),
        failure: String(e?.message || "请求失败"),
        fatal: true,
      });
    } finally {
      setAiBusy(false);
      setAiMode("");
    }
  };

  const setItemLevel = (line, value) => {
    const level = isValidLevel(value) ? Number(value) : null;
    setPreview((current) => (
      current
        ? {
          ...current,
          items: current.items.map((item) => (
            item.line === line
              ? withReasonStatus(
                {
                  ...item,
                  level,
                  ai_level_applied: false,
                },
                withoutDifficultyWarning(item.reason),
              )
              : item
          )),
        }
        : current
    ));
  };

  const setItemKp = (line, value) => {
    setPreview((current) => (
      current
        ? (() => {
          const items = current.items.map((item) => (
            item.line === line
              ? withReasonStatus(
                {
                  ...item,
                  kp_main: value,
                  need_new: value ? false : Boolean(item.ai_need_new),
                },
                [
                  withoutKnowledgeWarning(item.reason),
                  value ? "" : "知识点待打标",
                ].filter(Boolean).join("；"),
              )
              : item
          ));
          return summarizePreview(current, items);
        })()
        : current
    ));
  };

  const ensureAiActive = () => {
    if (!aiCancelRef.current) return;
    const error = new Error("AI 任务已取消");
    error.code = AI_CANCELLED;
    throw error;
  };

  const cancelAiRun = () => {
    if (!aiBusy || aiCancelRef.current) return;
    aiCancelRef.current = true;
    setAiCancelled(true);
    setAiSummary(
      `${AI_LABELS[aiMode] || "AI 处理"}正在取消：本次已完成 `
      + `${aiProgress.done}/${aiProgress.total}，已完成结果会保留`,
    );
  };

  const batchErrorMessage = (error) => {
    const status = Number(error?.status) || 0;
    const detail = String(error?.message || "网络请求失败").trim();
    return status ? `HTTP ${status}：${detail}` : `请求错误：${detail}`;
  };

  const beginAiCard = (mode, total) => {
    const label = AI_LABELS[mode] || "AI 处理";
    aiCancelRef.current = false;
    setAiCancelled(false);
    aiCardStartedRef.current = window.performance.now();
    aiCardRunRef.current += 1;
    setAiCard({
      runId: aiCardRunRef.current,
      mode,
      label,
      total,
      done: 0,
      status: "running",
      success: 0,
      failed: 0,
      failure: "",
      summary: "",
    });
    setAiSummary(`${label}：正在处理 0 / ${total}`);
  };

  const advanceAiCard = (done, total = null) => {
    setAiCard((current) => (
      current
        ? {
          ...current,
          done,
          total: total == null ? current.total : total,
        }
        : current
    ));
  };

  const completeAiCard = ({
    mode,
    total,
    success,
    failed,
    done = total,
    failure = "",
    fatal = false,
    cancelled = false,
  }) => {
    const label = AI_LABELS[mode] || "AI 处理";
    const reason = String(failure || "").trim();
    const summary = cancelled
      ? `${label}已取消：已完成 ${done}/${total}，成功 ${success}，失败 ${failed}`
      : fatal
        ? `${label}失败：${reason || "请求失败"}`
        : `${label}完成：成功 ${success}，失败 ${failed}${reason ? `；${reason}` : ""}`;
    setAiSummary(summary);
    const runId = aiCardRunRef.current;
    const finish = () => setAiCard((current) => (
      current?.runId === runId
        ? {
          ...current,
          mode,
          label,
          total,
          done,
          status: cancelled ? "cancelled" : fatal ? "error" : "done",
          success,
          failed,
          failure: reason,
          summary,
        }
        : current
    ));
    const elapsed = window.performance.now() - aiCardStartedRef.current;
    if (elapsed < 320) {
      window.setTimeout(finish, 320 - elapsed);
    } else {
      finish();
    }
  };

  const tagKnowledgePoints = async () => {
    if (!preview) return;
    if (!requireStudentAiKey("AI 标知识点")) return;
    setAiError(""); setAiRowErrors({});
    const llm = getLlm();
    const candidates = preview.items.filter(
      (item) => inAiScope(item.line)
        && !String(item.kp_main || "").trim(),
    );
    if (!candidates.length) return;

    beginAiCard("kp", candidates.length);
    setAiBusy(true); setAiMode("kp"); setErr("");
    setAiProgress({ done: 0, total: candidates.length });
    let items = preview.items;
    let processed = 0;
    let successCount = 0;
    let unresolvedCount = 0;
    let needNew = 0;
    const failures = {};
    try {
      const allowed = new Set((preview.kps || []).map((kp) => String(kp)));
      for (let start = 0; start < candidates.length; start += AI_BATCH_SIZE) {
        ensureAiActive();
        const batch = candidates.slice(start, start + AI_BATCH_SIZE);
        let result;
        try {
          result = await tagImportKnowledgePoints(
            batch.map((item) => ({
              line: item.line,
              stem: fieldText(item, "stem"),
              answer: fieldText(item, "answer"),
              solution: fieldText(item, "solution"),
            })),
            llm,
          );
          items = mergeSyncedPreviewItems(items, result);
        } catch (batchError) {
          const reason = batchErrorMessage(batchError);
          for (const item of batch) failures[item.line] = reason;
          processed = Math.min(candidates.length, start + batch.length);
          setAiRowErrors({ ...failures });
          setAiProgress({ done: processed, total: candidates.length });
          advanceAiCard(processed, candidates.length);
          continue;
        }
        const suggestions = new Map();
        for (const item of result.results || []) {
          const suggested = allowed.has(String(item.kp_main || ""))
            ? String(item.kp_main)
            : "";
          suggestions.set(item.line, {
            ...item,
            kp_main: suggested,
            need_new: Boolean(item.need_new) && !suggested,
          });
        }
        for (const item of batch) {
          const suggestion = suggestions.get(item.line);
          if (!suggestion) {
            failures[item.line] = "AI 未返回知识点结果";
            continue;
          }
          const nextKp = item.kp_main || suggestion.kp_main;
          if (!nextKp && !suggestion.need_new) {
            failures[item.line] = String(
              suggestion.reason || "AI 未返回知识点结果",
            );
            continue;
          }
          delete failures[item.line];
          successCount += 1;
          if (suggestion.need_new && !nextKp) needNew += 1;
          if (!nextKp) unresolvedCount += 1;
        }
        items = items.map((item) => {
          const suggestion = suggestions.get(item.line);
          if (!suggestion) return item;
          const nextKp = item.kp_main || suggestion.kp_main;
          const detail = String(suggestion.reason || suggestion.suggest || "").trim();
          const nextReason = suggestion.need_new && !nextKp
            ? `需新增知识点：${detail || "未匹配现有知识点"}`
            : withoutKnowledgeWarning(item.reason);
          return withReasonStatus(
            {
              ...item,
              kp_suggest: suggestion.kp_main,
              kp_suggest_reason: detail,
              kp_main: nextKp,
              need_new: Boolean(suggestion.need_new) && !nextKp,
              ai_need_new: Boolean(suggestion.need_new) && !nextKp,
            },
            nextReason,
          );
        });
        setAiRowErrors({ ...failures });
        setPreview((current) => (
          current ? summarizePreview(current, items) : current
        ));
        processed = Math.min(candidates.length, start + batch.length);
        setAiProgress({ done: processed, total: candidates.length });
        advanceAiCard(processed, candidates.length);
      }
      const failedCount = Object.keys(failures).length;
      setAiRowErrors(failures);
      if (failedCount) {
        setAiError(
          `AI 标知识点：成功 ${candidates.length - failedCount} 条，失败 ${failedCount} 条`,
        );
      }
      completeAiCard({
        mode: "kp",
        total: candidates.length,
        success: successCount,
        failed: failedCount,
        failure: Object.values(failures)[0] || "",
      });
      toast(needNew
        ? `AI 标知识点完成，本次 ${needNew} 道题匹配不到现有知识点（可新增，或在下拉里手工选）`
        : unresolvedCount
          ? `AI 标知识点完成，${unresolvedCount} 道待人工归类`
        : "AI 标知识点完成");
    } catch (e) {
      if (registerPreviewFailure(e, preview?.token, preview?.file)) {
        setErr(String(e?.message || "预览已失效").trim());
        setErrExpired(api.isAuthExpired(e));
      }
      setAiRowErrors({ ...failures });
      setPreview((current) => (current ? summarizePreview(current, items) : current));
      if (aiCancelRef.current || e?.code === AI_CANCELLED) {
        setAiSummary(
          `AI 标知识点已取消：已完成 ${processed}/${candidates.length}，`
          + `成功 ${successCount}，失败 ${Object.keys(failures).length}`,
        );
        completeAiCard({
          mode: "kp",
          total: candidates.length,
          done: processed,
          success: successCount,
          failed: Object.keys(failures).length,
          failure: Object.values(failures)[0] || "",
          cancelled: true,
        });
        toast(`已取消，保留已完成 ${successCount} 道知识点结果`);
        return;
      }
      const message = aiFailureText("AI 标知识点", e);
      setAiError(message);
      completeAiCard({
        mode: "kp",
        total: candidates.length,
        done: processed,
        success: successCount,
        failed: Math.max(1, candidates.length - processed),
        failure: String(e?.message || "请求失败"),
        fatal: true,
      });
    } finally {
      setAiBusy(false);
      setAiMode("");
    }
  };

  const tagDifficulty = async () => {
    if (!preview) return;
    if (!requireStudentAiKey("AI 标难度")) return;
    setAiError(""); setAiRowErrors({});
    const llm = getLlm();
    const candidates = preview.items.filter(
      (item) => inAiScope(item.line)
        && !isValidLevel(item.level),
    );
    if (!candidates.length) return;

    beginAiCard("level", candidates.length);
    setAiBusy(true); setAiMode("level"); setErr("");
    setAiProgress({ done: 0, total: candidates.length });
    let items = preview.items;
    let processed = 0;
    let successCount = 0;
    const failures = {};
    try {
      for (let start = 0; start < candidates.length; start += AI_BATCH_SIZE) {
        ensureAiActive();
        const batch = candidates.slice(start, start + AI_BATCH_SIZE);
        let result;
        try {
          result = await tagImportDifficulty(
            batch.map((item) => ({
              line: item.line,
              stem: fieldText(item, "stem"),
              answer: fieldText(item, "answer"),
              solution: fieldText(item, "solution"),
            })),
            llm,
          );
          items = mergeSyncedPreviewItems(items, result);
        } catch (batchError) {
          const reason = batchErrorMessage(batchError);
          for (const item of batch) failures[item.line] = reason;
          processed = Math.min(candidates.length, start + batch.length);
          setAiRowErrors({ ...failures });
          setAiProgress({ done: processed, total: candidates.length });
          advanceAiCard(processed, candidates.length);
          continue;
        }
        const suggestions = new Map();
        for (const item of result.results || []) {
          suggestions.set(item.line, item);
        }
        for (const item of batch) {
          const suggestion = suggestions.get(item.line);
          if (!suggestion) {
            failures[item.line] = "AI 未返回难度结果";
          } else if (suggestion.level == null) {
            failures[item.line] = String(
              suggestion.reason || "AI 未返回难度结果",
            );
          } else {
            delete failures[item.line];
            successCount += 1;
          }
        }
        items = items.map((item) => {
          const suggestion = suggestions.get(item.line);
          if (!suggestion) return item;
          const level = LEVELS.includes(Number(suggestion.level))
            ? Number(suggestion.level)
            : item.level;
          return withReasonStatus(
            {
              ...item,
              level,
              ai_suggestion: suggestion,
              ai_level_applied: suggestion.level != null,
            },
            suggestion.level == null
              ? [item.reason, suggestion.reason].filter(Boolean).join("；")
              : withoutDifficultyWarning(item.reason),
          );
        });
        setAiRowErrors({ ...failures });
        setPreview((current) => (
          current ? summarizePreview(current, items) : current
        ));
        processed = Math.min(candidates.length, start + batch.length);
        setAiProgress({ done: processed, total: candidates.length });
        advanceAiCard(processed, candidates.length);
      }
      const failedCount = Object.keys(failures).length;
      setAiRowErrors(failures);
      if (failedCount) {
        setAiError(
          `AI 标难度：成功 ${successCount} 条，失败 ${failedCount} 条`,
        );
      }
      completeAiCard({
        mode: "level",
        total: candidates.length,
        success: successCount,
        failed: failedCount,
        failure: Object.values(failures)[0] || "",
      });
      toast(failedCount
        ? `AI 标难度完成，成功 ${successCount} 道，失败 ${failedCount} 道`
        : "AI 标难度完成");
    } catch (e) {
      if (registerPreviewFailure(e, preview?.token, preview?.file)) {
        setErr(String(e?.message || "预览已失效").trim());
        setErrExpired(api.isAuthExpired(e));
      }
      setAiRowErrors({ ...failures });
      setPreview((current) => (current ? summarizePreview(current, items) : current));
      if (aiCancelRef.current || e?.code === AI_CANCELLED) {
        setAiSummary(
          `AI 标难度已取消：已完成 ${processed}/${candidates.length}，`
          + `成功 ${successCount}，失败 ${Object.keys(failures).length}`,
        );
        completeAiCard({
          mode: "level",
          total: candidates.length,
          done: processed,
          success: successCount,
          failed: Object.keys(failures).length,
          failure: Object.values(failures)[0] || "",
          cancelled: true,
        });
        toast(`已取消，保留已完成 ${successCount} 道难度结果`);
        return;
      }
      const message = aiFailureText("AI 标难度", e);
      setAiError(message);
      completeAiCard({
        mode: "level",
        total: candidates.length,
        done: processed,
        success: successCount,
        failed: Math.max(1, candidates.length - processed),
        failure: String(e?.message || "请求失败"),
        fatal: true,
      });
    } finally {
      setAiBusy(false);
      setAiMode("");
    }
  };

  const confirmImport = async () => {
    if (!preview) return;
    if (!preview.token) {
      const message = "这次预览已成功入库或记录已清理，不能重复入库。"
        + "需要继续导入，请重新拖入文件。";
      setErr(message);
      toast(message);
      return;
    }
    if (!selectedLines.length) {
      const message = "先勾选要入库的题";
      setErr(message);
      toast(message);
      return;
    }
    setBusy(true); setErr(""); setCommitFailure(null);
    try {
      if (isStudentMode) {
        const selected = new Set(selectedLines);
        const fileName = String(preview.file || lastFile?.name || "");
        const questions = preview.items
          .filter((item) => selected.has(item.line))
          .map((item) => ({
            line: item.line,
            stem: fieldText(item, "stem"),
            answer: fieldText(item, "answer"),
            options: item.options || [],
            solution: normalizeSolution(item.solution),
            kp_main: String(item.kp_main || ""),
            level: item.level,
            type: String(item.type || "calc"),
            source: String(item.source || fileName),
            images: item.images || [],
            stats: item.stats || undefined,
          }));
        const result = await mybankApi.mybankImportCommit({
          file: fileName,
          token: preview.token,
          questions,
        });
        const importedCount = Number(result.imported?.length) || 0;
        const failureRows = commitFailureRows(result);
        if (importedCount <= 0) {
          const reason = String(result.reason || "").trim()
            || "没有入库任何题目，逐行原因如下";
          setCommitInfo(null);
          setCommitFailure(commitFailureState(result, reason));
          setErr(reason);
          toast(reason);
          return;
        }
        const partialMessage = partialImportMessage(importedCount, failureRows);
        setCommitFailure(failureRows.length
          ? commitFailureState(
            { ...result, message: partialMessage },
            "",
          )
          : null);
        setCommitInfo({
          ...result,
          file: fileName,
          ok: importedCount,
          skipped: Number(result.skipped?.length) || 0,
          failed: Number(result.failed?.length) || 0,
        });
        applyCommittedPreview(result);
        toast(failureRows.length ? partialMessage : `已入库 ${importedCount} 道`);
        onDone?.({ ...result, file: fileName });
        return;
      }
      const overrides = {};
      for (const item of preview.items) {
        if (!selectedLines.includes(item.line) || item.status === "reject") continue;
        const override = {};
        const effectiveLevel = isValidLevel(item.level) ? Number(item.level) : 2;
        const previewLevel = isValidLevel(item.preview_level) ? Number(item.preview_level) : 2;
        if (effectiveLevel !== previewLevel) {
          override.level = effectiveLevel;
        }
        if (String(item.kp_main || "") !== String(item.preview_kp_main || "")) {
          override.kp_main = String(item.kp_main || "");
        }
        for (const field of ["stem", "answer"]) {
          const currentText = fieldText(item, field);
          if (currentText !== String(item.preview_fields?.[field] || "")) {
            override[field] = currentText;
          }
        }
        const currentSolution = normalizeSolution(item.solution);
        const previewSolution = normalizeSolution(item.preview_solution);
        if (JSON.stringify(currentSolution) !== JSON.stringify(previewSolution)) {
          override.solution = currentSolution;
        }
        if (Object.keys(override).length) overrides[String(item.line)] = override;
      }
      const result = await api.adminImportCommit(
        {
          token: preview.token,
          lines: selectedLines,
          ...(Object.keys(overrides).length ? { overrides } : {}),
        },
        token.trim(),
      );
      const importedCount = Number(result.ok) || 0;
      if (importedCount > 0) {
        const queuedCount = Number(result.queued) || 0;
        const failureRows = commitFailureRows(result);
        const partialMessage = partialImportMessage(importedCount, failureRows);
        setCommitInfo({ ...result, ok: importedCount, queued: queuedCount });
        setCommitFailure(failureRows.length
          ? commitFailureState(
            { ...result, message: partialMessage },
            "",
          )
          : null);
        applyCommittedPreview(result);
        toast(failureRows.length
          ? partialMessage
          : `已入库 ${importedCount} 道`);
      } else {
        const reason = String(result.reason || "").trim()
          || "没有入库任何题目，逐行原因如下";
        setCommitInfo(null);
        setCommitFailure(commitFailureState(result, reason));
        setErr(reason);
        toast(reason);
      }
    } catch (e) {
      const detail = String(e?.message || "请求失败").trim();
      const payload = e?.payload && typeof e.payload === "object" ? e.payload : null;
      if (registerPreviewFailure(e, preview.token, preview.file)) {
        setCommitFailure(null);
        setErr(detail);
        setErrExpired(api.isAuthExpired(e));
        toast(detail);
        return;
      }
      // 400 只会展示后端 detail；保留当前预览，供用户排错后直接重试。
      setCommitFailure(payload ? commitFailureState(payload, detail) : {
        message: detail,
        rows: [],
      });
      setErr(detail);
      toast(detail);
      setErrExpired(api.isAuthExpired(e));
    } finally { setBusy(false); }
  };

  const undoImport = async () => {
    if (!commitInfo || !commitInfo.batch_id) return;
    setBusy(true); setErr("");
    try {
      if (isStudentMode) {
        const result = await mybankApi.mybankUndoBatch(commitInfo.batch_id);
        const removed = Number(result.ok) || 0;
        setCommitInfo((current) => ({ ...current, undone: true, removed }));
        toast(`已撤销本批 ${removed} 道`);
        onDone?.({ ...result, undone: true, file: commitInfo.file || "" });
        return;
      }
      const result = await api.adminImportUndo(commitInfo.batch_id, token.trim());
      setCommitInfo((current) => ({ ...current, undone: true, removed: result.removed }));
      toast(`已撤销本批 ${result.removed} 道`);
    } catch (e) {
      setErr(e.message);
      setErrExpired(api.isAuthExpired(e));
    } finally { setBusy(false); }
  };

  const cancelPreview = () => {
    setPreview(null);
    setPreviewRestoreSession(null);
    setPreviewRestoring(false);
    setPreviewRecovery(null);
    setPreviewReloading(false);
    removeLocalValue(storageKey(IMPORT_PREVIEW_STORAGE_KEY, mode));
    setPreviewPage(1);
    setSelectedLines([]);
    setAiScope("all");
    setExpandedLines([]);
    setFixedFormulaLines([]);
    setLatexFixMessages({});
    setLatexFailedRequests([]);
    setSolutionErrors({});
    setAnswerErrors({});
    setAiError("");
    setAiSummary("");
    setAiCard(null);
    setAiCancelled(false);
    setAiRowErrors({});
    setCommitInfo(null);
    setCommitFailure(null);
    setErr("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const downloadExport = async (fmt) => {
    if (!requireOperationAccess()) return;
    setExporting(fmt); setErr("");
    try {
      const result = await api.adminExport(fmt, token.trim());
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`已导出 ${fmt.toUpperCase()}`);
    } catch (e) {
      setErr(e.message);
      setErrExpired(api.isAuthExpired(e));
    } finally { setExporting(""); }
  };

  useEffect(() => {
    if (canOperate) return;
    setPreview(null);
    setPreviewRestoreSession(null);
    setPreviewRestoring(false);
    removeLocalValue(storageKey(IMPORT_PREVIEW_STORAGE_KEY, mode));
    setSelectedLines([]);
    setAiScope("all");
    setExpandedLines([]);
    setFixedFormulaLines([]);
    setLatexFixMessages({});
    setLatexFailedRequests([]);
    setSolutionErrors({});
    setAnswerErrors({});
    setAiError("");
    setAiSummary("");
    setAiCard(null);
    setAiCancelled(false);
    setAiRowErrors({});
    setCommitInfo(null);
    setCommitFailure(null);
    setErr("");
    setErrExpired(false);
    setLastFile(null);
    setScanOffer(null);
    setScanJob(null);
    setScanResumed(false);
    setScanError("");
    setScanRangeError("");
    setScanPageNotice("");
    setScanResultNotice(null);
    clearScanPoll();
  }, [token, mode, canOperate, isStudentMode]);

  useEffect(() => () => {
    if (previewTimerRef.current) window.clearInterval(previewTimerRef.current);
    clearScanPoll();
  }, []);

  const llmKeyReady = Boolean(String(getLlm()?.key || "").trim());
  const scanModelLabel = String(getLlm()?.model || "").trim() || "服务端默认";
  const safePreviewPage = preview
    ? Math.min(previewPage, Math.max(1, Math.ceil(preview.items.length / PREVIEW_PAGE_SIZE)))
    : 1;
  const currentPageLineSet = new Set(
    preview
      ? preview.items
        .slice(
          (safePreviewPage - 1) * PREVIEW_PAGE_SIZE,
          safePreviewPage * PREVIEW_PAGE_SIZE,
        )
        .map((item) => item.line)
      : [],
  );
  const scopeSelectedSet = new Set(selectedLines);
  const inAiScope = (line) => aiScope !== "selected" || scopeSelectedSet.has(line);
  const aiScopeLabel = aiScope === "selected" ? "已选" : "全部";
  const aiCandidateCount = preview
    ? preview.items.filter(
      (item) => inAiScope(item.line)
        && !isValidLevel(item.level),
    ).length
    : 0;
  const solutionCandidateCount = preview
    ? preview.items.filter(
      (item) => inAiScope(item.line)
        && normalizeSolution(item.solution).length === 0,
    ).length
    : 0;
  const answerCandidateCount = preview
    ? preview.items.filter(
      (item) => selectedLines.includes(item.line)
        && !fieldText(item, "answer").trim(),
    ).length
    : 0;
  const formulaFailureCount = preview
    ? formulaFieldCount(preview.items.filter((item) => inAiScope(item.line)))
    : 0;
  const formulaIssueKeys = new Set(
    preview
      ? preview.items.flatMap((item) => (
        [...formulaFields(item)].map((field) => latexRequestKey(item.line, field))
      ))
      : [],
  );
  const activeLatexFailures = latexFailedRequests.filter(
    (entry) => formulaIssueKeys.has(latexRequestKey(entry.line, entry.field)),
  );
  const activeLatexRetryKeys = activeLatexFailures.map(
    (entry) => latexRequestKey(entry.line, entry.field),
  );
  const kpCandidateCount = preview
    ? preview.items.filter(
      (item) => inAiScope(item.line)
        && !String(item.kp_main || "").trim(),
    ).length
    : 0;
  const knowledgePoints = preview?.kps || [];
  const allPreviewLines = preview
    ? allImportLines(preview.items)
    : [];
  const selectableLines = preview
    ? importableLines(preview.items)
    : [];
  const completeLines = preview
    ? completeImportLines(preview.items)
    : [];
  useEffect(() => {
    if (!preview) return;
    const allowed = new Set(allImportLines(preview.items));
    setSelectedLines((current) => {
      const next = current.filter((line) => allowed.has(line));
      return next.length === current.length ? current : next;
    });
  }, [preview]);
  const missingAnswerCount = preview
    ? preview.items.filter(
      (item) => !fieldText(item, "answer").trim(),
    ).length
    : 0;
  const missingSolutionCount = preview
    ? preview.items.filter(
      (item) => normalizeSolution(item.solution).length === 0,
    ).length
    : 0;
  const skippedSelectionCount = preview
    ? Math.max(0, preview.items.length - selectedLines.length)
    : 0;
  const previewHumanSummary = preview
    ? (() => {
      const missing = [
        missingAnswerCount ? `${missingAnswerCount} 道缺答案` : "",
        missingSolutionCount ? `${missingSolutionCount} 道缺解析` : "",
      ].filter(Boolean).join("、");
      const availability = preview.reject === 0
        ? "全部可入库"
        : `${preview.pass} 道可入库`;
      const missingText = missing ? `（其中 ${missing}，可在下方用 AI 补齐）` : "";
      const rejectedText = preview.reject
        ? `；${preview.reject} 道题干或公式异常，需先修正`
        : "";
      return `共 ${preview.items.length} 道，${availability}${missingText}${rejectedText}`;
    })()
    : "";
  const previewPageCount = preview
    ? Math.max(1, Math.ceil(preview.items.length / PREVIEW_PAGE_SIZE))
    : 1;
  const currentPreviewPage = Math.min(previewPage, previewPageCount);
  const pageItems = preview
    ? preview.items.slice(
      (currentPreviewPage - 1) * PREVIEW_PAGE_SIZE,
      currentPreviewPage * PREVIEW_PAGE_SIZE,
    )
    : [];
  const currentPageLines = pageItems.map((item) => item.line);
  const allCurrentPageSelected = currentPageLines.length > 0
    && currentPageLines.every((line) => selectedLines.includes(line));
  const scanSelection = scanPageSelection(
    scanStartPage,
    scanEndPage,
    scanOffer?.pages,
  );
  const scanInputMessage = scanRangeError || scanSelection.error || scanPageNotice;

  const changeScanPage = (setter, value) => {
    const totalPages = Number(scanOffer?.pages) || 0;
    if (!value) {
      setter("");
      setScanRangeError("");
      setScanPageNotice("");
      return;
    }
    const page = Number(value);
    if (totalPages > 0 && page > totalPages) {
      setter(String(totalPages));
      setScanRangeError("");
      setScanPageNotice(`最多 ${totalPages} 页`);
      return;
    }
    if (page < 1) {
      setter("1");
      setScanRangeError("");
      setScanPageNotice("页码从 1 开始");
      return;
    }
    setter(value);
    setScanRangeError("");
    setScanPageNotice("");
  };

  const toggleCurrentPageSelection = () => {
    const currentPageSet = new Set(currentPageLines);
    setSelectedLines((current) => (
      allCurrentPageSelected
        ? current.filter((line) => !currentPageSet.has(line))
        : Array.from(new Set([...current, ...currentPageLines]))
    ));
  };

  if (authExpired) {
    return (
      <div className="container admin-import-page">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "18px 0 10px" }}>
          {exitButton()}
        </div>
        <AuthExpiredNotice
          detail={isStudentMode
            ? "登录已失效，请重新登录后继续导入。"
            : "学生登录态已失效；管理员口令不会被一并清除。"}
        />
      </div>
    );
  }

  return (
    <div className="container admin-import-page">
      <div className="label">{isStudentMode ? "我的题库" : "管理员"}</div>
      <h1 className="h1 admin-import-title">
        {isStudentMode ? "导入我的题" : "导入题库"}
      </h1>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "10px 0 4px" }}>
        {exitButton()}
        {isStudentMode ? (
          null
        ) : (
          <>
            <Link className="btn btn-sm btn-quiet" to="/admin/review">审核队列</Link>
            <Link className="btn btn-sm btn-quiet" to="/admin/question-new">新建题目</Link>
            {(!isTeacherView || adminUnlocked) && (
              <Link className="btn btn-sm btn-quiet" to="/admin/publish">发布到所有人</Link>
            )}
          </>
        )}
      </div>
      <p className="lead admin-import-lead">
        CSV / Excel / JSON / JSONL / 纯文本 / PDF 都认。扫描件会先确认页范围，
        再逐页 AI 转录并进入现有的逐题预览。
      </p>

      <div
        className={`import-drop-zone${drag ? " is-drag" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); doPreview(e.dataTransfer.files[0]); }}
        onClick={() => fileRef.current && fileRef.current.click()}
      >
        <div className="h3 import-drop-title">
          {busy
            ? (scanJob
              ? "正在逐页转录扫描件，完成后会进入预览"
              : previewIsPdf && previewWait >= 10
              ? "正在用 AI 重构公式，最多需要 2 分钟，别关页面"
              : "正在解析…")
            : "把文件拖到这里先预览"}
        </div>
        {busy && (
          <div className="dim import-drop-hours num">
            {scanJob
              ? scanEtaText(scanJob)
              : `正在处理，已等待 ${previewWait} 秒`}
            {!scanJob && lastFile && !/\.pdf$/i.test(lastFile.name || "")
              ? "（表格要逐条用 AI 标知识点，整份处理完才出结果）"
              : ""}
          </div>
        )}
        <div className="dim import-drop-hint">
          CSV / XLSX / JSON / JSONL / TXT / MD / PDF，一次一个文件；扫描件会先确认页范围
        </div>
        <input ref={fileRef} type="file" accept={ACCEPT} style={{ display: "none" }}
          onChange={(e) => { doPreview(e.target.files[0]); e.target.value = ""; }} />
      </div>

      {previewRestoring && !preview && (
        <section className="import-preview-reload" role="status" aria-live="polite">
          <div>
            <span className="import-ai-spinner" aria-hidden="true" />
            {" "}正在恢复上次的预览…
          </div>
          <div className="import-preview-reload-meta">
            {(previewRestoreSession?.file || "原预览")}
            {" · "}可入库 {Number(previewRestoreSession?.counts?.pass) || 0}
            {" · "}需修正 {Number(previewRestoreSession?.counts?.reject) || 0}
          </div>
        </section>
      )}

      {scanOffer && (
        <div className="import-ai-card-backdrop" role="presentation">
          <section
            className="import-ai-card import-scan-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="scan-confirm-title"
          >
            <div className="import-ai-card-title" id="scan-confirm-title">
              这是扫描件（没有文字层）：共 {scanOffer.pages || "未知"} 页
            </div>
            <div className="import-scan-copy">
              逐页用 AI 转录，内部按每批最多 30 页顺序自动处理
            </div>
            <div className="import-scan-range">
              <label htmlFor="scan-start-page">
                <span>起始页</span>
                <input
                  id="scan-start-page"
                  className={`input${scanSelection.error ? " is-invalid" : ""}`}
                  type="number"
                  min="1"
                  max={scanOffer.pages || undefined}
                  step="1"
                  value={scanStartPage}
                  autoFocus
                  onChange={(event) => changeScanPage(
                    setScanStartPage,
                    event.target.value,
                  )}
                />
              </label>
              <label htmlFor="scan-end-page">
                <span>结束页</span>
                <input
                  id="scan-end-page"
                  className={`input${scanSelection.error ? " is-invalid" : ""}`}
                  type="number"
                  min="1"
                  max={scanOffer.pages || undefined}
                  step="1"
                  value={scanEndPage}
                  onChange={(event) => changeScanPage(
                    setScanEndPage,
                    event.target.value,
                  )}
                />
              </label>
              <span className="import-scan-total dim">
                （共 {scanOffer.pages || "未知"} 页）
              </span>
            </div>
            <div className="import-scan-estimate" aria-live="polite">
              {scanSelection.error ? (
                <span className="import-scan-range-error">{scanInputMessage}</span>
              ) : (
                <>
                  将按顺序处理 {scanSelection.pages} 页
                  {" · "}首次按每页约 {SCAN_FALLBACK_PAGE_SECONDS} 秒估算
                  {" "}{Math.ceil(scanSelection.estimateSeconds / 60)} 分钟
                  {" · "}{scanEstimateCost(scanSelection.pages)}
                </>
              )}
            </div>
            <div className="import-scan-note">转录模型：{scanModelLabel}</div>
            {!scanSelection.error && scanPageNotice && (
              <div className="import-scan-range-error">{scanPageNotice}</div>
            )}
            <div className="import-scan-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={Boolean(scanSelection.error) || !llmKeyReady || busy}
                onClick={startScanJob}
              >
                开始转录
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={busy}
                onClick={() => {
                  setScanOffer(null);
                  setScanRangeError("");
                  setScanPageNotice("");
                }}
              >
                取消
              </button>
            </div>
            {!llmKeyReady && (
              <div className="import-scan-key-hint">
                先在 <Link to="/settings">设置</Link> 里填写 AI Key，才能开始转录。
              </div>
            )}
          </section>
        </div>
      )}

      {scanJob && scanJob.state !== "done" && scanJob.state !== "partial" && (
        <div className="import-scan-progress-inline">
          <section
            className={`import-ai-card import-scan-card is-${scanJob.state}`}
            role="status"
            aria-live="polite"
          >
            <div className="import-ai-card-title">
              {(scanJob.state === "running" || scanJob.state === "cancelling") && (
                <span className="import-ai-spinner" aria-hidden="true" />
              )}
              <span>
                {scanResumed ? "继续显示任务进度：" : ""}
                {scanJob.state === "running"
                  ? "正在逐页转录扫描件…"
                  : scanJob.state === "cancelling"
                    ? "正在取消…"
                    : scanJob.state === "cancelled"
                      ? "转录已取消"
                      : "转录失败"}
              </span>
            </div>
            <div className="import-scan-progress-track" aria-hidden="true">
              <span style={{
                width: `${Math.min(100, Math.round(
                  (Number(scanJob.done) / Math.max(1, Number(scanJob.total))) * 100,
                ))}%`,
              }} />
            </div>
            <div className="import-ai-card-progress num">
              {scanEtaText(scanJob)}
              {" · "}已抽到 {scanJob.questions} 道题
              {" · "}已用 {formatScanElapsed(
                scanJob.elapsedSeconds || Math.floor((Date.now() - scanJob.startedAt) / 1000),
              )}
            </div>
            <div className="import-scan-note">
              {scanJob.estimateCost}
              {" · "}模型：{scanJob.modelUsed || scanModelLabel}
              {scanJob.cacheHits > 0 ? ` · 缓存命中 ${scanJob.cacheHits} 页` : ""}
              {scanJob.verifyCalls > 0
                ? ` · 复核 ${scanJob.verifyCalls} 块，修正 ${scanJob.verifyFixes} 处`
                : ""}
              {scanJob.verifyFailed > 0 ? ` · 复核失败 ${scanJob.verifyFailed} 块` : ""}
            </div>
            {scanJob.splitNotices?.length > 0 && scanJob.splitNotices.map((notice) => (
              <div className="import-scan-note" key={notice}>{notice}</div>
            ))}
            {scanError && <div className="import-scan-error">{scanError}</div>}
            {!isStudentMode && (
              <div className="import-scan-actions">
                {(scanJob.state === "running" || scanJob.state === "cancelling") ? (
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={scanJob.state === "cancelling"}
                    onClick={cancelScanJob}
                  >
                    取消
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setScanJob(null);
                      setScanError("");
                    }}
                  >
                    关闭
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {err && (
        <div className="notice" style={{ marginTop: 16, borderLeftColor: "var(--bad)" }}>
          {err}
          {errExpired ? (
            <Link to="/login" className="btn btn-sm" style={{ marginLeft: 10 }}>去登录</Link>
          ) : previewRecovery?.token ? (
            <button
              type="button"
              className="btn btn-sm"
              style={{ marginLeft: 10 }}
              disabled={previewReloading}
              onClick={reloadExpiredPreview}
            >
              {previewReloading ? "正在重新加载…" : "重新加载预览"}
            </button>
          ) : lastFile && (
            <button type="button" className="btn btn-sm" style={{ marginLeft: 10 }} onClick={() => doPreview(lastFile)}>重试</button>
          )}
        </div>
      )}

      {commitFailure && (
        <section
          className="import-warning-panel"
          style={{ marginTop: 12 }}
          aria-label="入库失败明细"
        >
          <div className="import-warning-panel-head">
            <strong>
              {commitInfo?.ok > 0 ? "部分题目未入库：" : "入库未完成："}
              {commitFailure.message}
            </strong>
            {commitFailure.rows.length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                onClick={async () => {
                  const copied = await copyPlainText(
                    commitFailure.rows.map((row) => row.reason).join("\n"),
                  );
                  toast(copied ? "失败原因已复制" : "复制失败，请手动选择文字");
                }}
              >
                复制原因
              </button>
            )}
          </div>
          {commitFailure.rows.length > 0 && (
            <div className="import-warning-list import-commit-failure-list" role="list">
              {commitFailure.rows.map((row) => (
                <div className="import-warning-item" key={row.key} role="listitem">
                  <span className="import-warning-reason">{row.reason}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {scanResultNotice && (
        <div className="import-scan-result-notice" role="status">
          {scanResultNotice.pagesDone > 0 && scanResultNotice.actualElapsedSeconds > 0 && (
            <div>
              {scanResultNotice.pagesDone} 页共用了{" "}
              {formatScanSpan(scanResultNotice.actualElapsedSeconds)}
              （平均 {Math.max(
                1,
                Math.round(
                  scanResultNotice.actualAvgPageSeconds
                  || scanResultNotice.actualElapsedSeconds / scanResultNotice.pagesDone,
                ),
              )} 秒/页）
            </div>
          )}
          <div>本次转录模型：{scanResultNotice.modelUsed || scanModelLabel}</div>
          <div>
            公式复核 {scanResultNotice.verifyCalls} 块，修正 {scanResultNotice.verifyFixes} 处
            {scanResultNotice.verifyFailed > 0
              ? `，失败 ${scanResultNotice.verifyFailed} 块（已保留原文）`
              : ""}
          </div>
          {scanResultNotice.splitNotices?.length > 0
            && scanResultNotice.splitNotices.map((notice) => (
              <div key={notice}>{notice}</div>
            ))}
          {scanResultNotice.pageErrors?.length > 0 && (
            <div>
              {scanResultNotice.state === "partial" ? "部分页面转录失败：" : "页面转录失败："}
              {scanResultNotice.pageErrors.map((item) => (
                `第 ${item.page} 页：${item.error || "未知原因"}`
              )).join("；")}
            </div>
          )}
        </div>
      )}

      {aiCard && (
        <div className="import-scan-progress-inline">
          <section
            className={`import-ai-card is-${aiCard.status}`}
            role="status"
            aria-live="polite"
            aria-label={`${aiCard.label}进度`}
          >
            <div className="import-ai-card-title">
              {aiCard.status === "running" ? (
                <>
                  <span className="import-ai-spinner" aria-hidden="true" />
                  <span>正在 {aiCard.label}…</span>
                </>
              ) : (
                <span>
                  {aiCard.label}
                  {aiCard.status === "error"
                    ? "失败"
                    : aiCard.status === "cancelled" ? "已取消" : "完成"}
                </span>
              )}
            </div>
            {aiCard.status === "running" ? (
              <>
                <div className="import-ai-card-progress num">
                  {aiCancelled ? "正在取消" : "正在"} {aiCard.label} {aiCard.done}/{aiCard.total}
                </div>
                <div className="import-ai-card-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    disabled={aiCancelled}
                    onClick={cancelAiRun}
                  >
                    {aiCancelled ? "正在取消…" : "取消"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="import-ai-card-progress num">
                  已完成 {aiCard.done}/{aiCard.total}，成功 {aiCard.success}，失败 {aiCard.failed}
                </div>
                {aiCard.failure && (
                  <div className="import-ai-card-failure" title={aiCard.failure}>
                    {aiCard.failure}
                  </div>
                )}
                {aiCard.mode === "solution" && Object.keys(solutionErrors).length > 0 && (
                  <div className="import-ai-failure-list">
                    {Object.entries(solutionErrors).map(([line, reason]) => (
                      <div key={line}>
                        第 {line} 行解析失败：{String(reason || "AI 未返回合法解析")}
                      </div>
                    ))}
                  </div>
                )}
                {aiCard.mode === "answer" && Object.keys(answerErrors).length > 0 && (
                  <div className="import-ai-failure-list">
                    {Object.entries(answerErrors).map(([line, reason]) => (
                      <div key={line}>
                        第 {line} 行未确定答案：{String(reason || "请人工核对")}
                      </div>
                    ))}
                  </div>
                )}
                <div className="import-ai-card-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setAiCard(null)}
                  >
                    关闭
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {canOperate && preview && (
        <div className="import-preview-shell">
          {(preview.sheets_read?.length > 0 || preview.sheets_skipped?.length > 0) && (
            <div className="import-math-depth-hint" role="note">
              已读取工作表：{preview.sheets_read?.join("、") || "无"}（{preview.total} 行）
              {preview.sheets_skipped?.length > 0 && (
                <>；已跳过：{preview.sheets_skipped.join("、")}</>
              )}
            </div>
          )}
          <div className="import-quality-summary import-quality-summary-human">
            <span className="import-human-summary">{previewHumanSummary}</span>
            <div className="import-preview-view-actions">
              <button type="button" className="btn btn-sm btn-quiet"
                onClick={() => setExpandedLines(preview.items.map((item) => item.line))}>
                全部展开预览
              </button>
              <button type="button" className="btn btn-sm btn-quiet"
                disabled={!expandedLines.length}
                onClick={() => setExpandedLines([])}>
                全部收起
              </button>
            </div>
          </div>

          <div className="import-ai-tools" ref={aiToolsRef}>
            <button
              type="button"
              className={`btn import-ai-tools-trigger${aiToolsOpen ? " is-open" : ""}`}
              aria-expanded={aiToolsOpen}
              aria-controls="import-ai-tools-panel"
              onClick={() => setAiToolsOpen((open) => !open)}
            >
              AI 工具 <span aria-hidden="true">▾</span>
            </button>
            {aiToolsOpen && (
              <div
                className="import-ai-tools-panel"
                id="import-ai-tools-panel"
                role="group"
                aria-label="AI 批量工具"
              >
                <div className="import-ai-scope" role="group" aria-label="作用范围">
                  <span className="import-ai-scope-label">作用范围</span>
                  <button
                    type="button"
                    className={`btn btn-sm${aiScope === "all" ? "" : " btn-quiet"}`}
                    aria-pressed={aiScope === "all"}
                    onClick={() => setAiScope("all")}
                  >
                    全部 {preview.items.length} 道
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm${aiScope === "selected" ? "" : " btn-quiet"}`}
                    aria-pressed={aiScope === "selected"}
                    disabled={!selectedLines.length}
                    title={selectedLines.length ? "" : "先勾选题目"}
                    onClick={() => setAiScope("selected")}
                  >
                    已选 {selectedLines.length} 道
                  </button>
                </div>
                <button
                  type="button"
                  className="import-ai-tool-row"
                  disabled={busy || aiBusy || !preview.token || formulaFailureCount === 0}
                  onClick={() => fixFormulaForLines(
                    preview.items
                      .filter((item) => inAiScope(item.line))
                      .map((item) => item.line),
                  )}
                >
                  <span className="import-ai-tool-label">AI 修公式</span>
                  <span className="import-ai-tool-count">
                    {aiBusy && aiMode === "latex"
                      ? `${aiProgress.done}/${aiProgress.total}`
                      : activeLatexFailures.length
                        ? `还剩 ${activeLatexFailures.length} 处失败`
                        : formulaFailureCount === 0
                          ? "已完成"
                          : `${aiScopeLabel} ${formulaFailureCount} 处`}
                  </span>
                </button>
                <button
                  type="button"
                  className="import-ai-tool-row"
                  disabled={busy || aiBusy || !preview.token || kpCandidateCount === 0}
                  onClick={tagKnowledgePoints}
                >
                  <span className="import-ai-tool-label">AI 标知识点</span>
                  <span className="import-ai-tool-count">
                    {aiBusy && aiMode === "kp"
                      ? `${aiProgress.done}/${aiProgress.total}`
                      : kpCandidateCount === 0
                        ? "已完成"
                        : `${aiScopeLabel} ${kpCandidateCount} 道`}
                  </span>
                </button>
                <button
                  type="button"
                  className="import-ai-tool-row"
                  disabled={busy || aiBusy || !preview.token || aiCandidateCount === 0}
                  onClick={tagDifficulty}
                >
                  <span className="import-ai-tool-label">AI 标难度</span>
                  <span className="import-ai-tool-count">
                    {aiBusy && aiMode === "level"
                      ? `${aiProgress.done}/${aiProgress.total}`
                      : aiCandidateCount === 0
                        ? "已完成"
                        : `${aiScopeLabel} ${aiCandidateCount} 道`}
                  </span>
                </button>
                <button
                  type="button"
                  className="import-ai-tool-row"
                  disabled={busy || aiBusy || !preview.token || solutionCandidateCount === 0}
                  onClick={() => generateSolutionsForLines(
                    preview.items
                      .filter((item) => (
                        inAiScope(item.line)
                        && normalizeSolution(item.solution).length === 0
                      ))
                      .map((item) => item.line),
                  )}
                >
                  <span className="import-ai-tool-label">AI 生成解析</span>
                  <span className="import-ai-tool-count">
                    {aiBusy && aiMode === "solution"
                      ? `${aiProgress.done}/${aiProgress.total}`
                      : solutionCandidateCount === 0
                        ? "已完成"
                        : `${aiScopeLabel} ${solutionCandidateCount} 道`}
                  </span>
                </button>
                <button
                  type="button"
                  className="import-ai-tool-row"
                  disabled={busy || aiBusy || !preview.token || answerCandidateCount === 0}
                  onClick={() => fillAnswersForLines(selectedLines)}
                >
                  <span className="import-ai-tool-label">AI 补答案</span>
                  <span className="import-ai-tool-count">
                    {aiBusy && aiMode === "answer"
                      ? `${aiProgress.done}/${aiProgress.total}`
                      : answerCandidateCount === 0
                        ? "已选行无空缺答案"
                        : `已选 ${answerCandidateCount} 道`}
                  </span>
                </button>
                {!llmKeyReady && (
                  <Link className="sm import-ai-key-hint" to="/settings">
                    先在设置里填 AI Key
                  </Link>
                )}
                {activeLatexFailures.length > 0 && (
                  <div className="import-ai-tool-failures">
                    <button
                      type="button"
                      className="btn btn-sm btn-bad import-ai-retry"
                      disabled={busy || aiBusy || !preview.token}
                      onClick={() => fixFormulaForLines(
                        [...new Set(activeLatexFailures.map((entry) => entry.line))],
                        { retryKeys: activeLatexRetryKeys },
                      )}
                    >
                      重试失败的 {activeLatexFailures.length} 处
                    </button>
                    <div className="import-ai-failure-list">
                      {activeLatexFailures.map((entry) => (
                        <div key={latexRequestKey(entry.line, entry.field)}>
                          第 {entry.line} 行·{latexFieldLabel(entry.field)}：
                          {entry.reason}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {(aiError || aiSummary) && (
            <div className="import-attention-list" aria-live="polite">
              {aiSummary && (
                <div className="import-attention-item is-ai-result" title={aiSummary}>
                  {aiSummary}
                </div>
              )}
              {aiError && (
                <div className="import-attention-item is-bad" role="alert">
                  {aiError}
                </div>
              )}
            </div>
          )}

          <div className="import-table-meta">
            <span>
              已选 {selectedLines.length} / 共 {preview.items.length}
              （{skippedSelectionCount} 道已跳过）
            </span>
            <span>每页 {PREVIEW_PAGE_SIZE} 题</span>
          </div>
          <div className="import-table-wrap">
            <table className="import-preview-table">
              <colgroup>
                <col style={{ width: "3%" }} />
                <col style={{ width: "5%" }} />
                <col style={{ width: "4%" }} />
                <col style={{ width: "5%" }} />
                <col style={{ width: "7%" }} />
                <col style={{ width: "23%" }} />
                <col style={{ width: "15%" }} />
                <col style={{ width: "12%" }} />
                <col style={{ width: "13%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "3%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="全选或全不选当前页所有题目"
                      disabled={!preview.token || !currentPageLines.length || aiBusy}
                      checked={allCurrentPageSelected}
                      onChange={toggleCurrentPageSelection}
                    />
                  </th>
                  <th>展开</th>
                  <th>行号</th>
                  <th>状态</th>
                  <th>题号</th>
                  <th>题干</th>
                  <th>答案</th>
                  <th>解析</th>
                  <th>知识点</th>
                  <th>难度</th>
                  <th aria-label="题目提示"></th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((item) => {
                  const rejected = item.status === "reject";
                  const statusText = rejected ? "驳回" : "通过";
                  const solutionSteps = normalizeSolution(item.solution);
                  const solutionCount = solutionSteps.length;
                  const solutionText = solutionSteps.join("\n");
                  const answerText = fieldText(item, "answer").trim();
                  const complete = !rejected
                    && Boolean(fieldText(item, "stem").trim())
                    && Boolean(answerText)
                    && solutionCount > 0;
                  const expanded = expandedLines.includes(item.line);
                  const solutionFailure = solutionErrors[item.line];
                  const answerFailure = answerErrors[item.line];
                  const latexFailure = latexFixMessages[item.line];
                  const aiRowFailure = aiRowErrors[item.line];
                  const noteText = [
                    ...questionNotes(item),
                    ...(rejected ? [multilineReason(item.reason)] : []),
                    ...formulaIssuesForItem(item).map((issue) => issue.error),
                    solutionFailure ? `解析生成失败：${actionableReason(solutionFailure)}` : "",
                    answerFailure ? `答案未确定：${actionableReason(answerFailure)}` : "",
                    latexFailure ? `公式修复失败：${actionableReason(latexFailure)}` : "",
                    aiRowFailure ? `AI 调用失败：${actionableReason(aiRowFailure)}` : "",
                  ]
                    .filter(Boolean)
                    .flatMap((value) => value.split("\n"))
                    .filter((value, index, values) => value && values.indexOf(value) === index)
                    .join("\n");
                  const markerTitle = noteText || (
                    complete ? "题干、答案、解析齐全" : "可入库"
                  );
                  const suggestion = item.ai_suggestion;
                  const suggestionTitle = suggestion
                    ? [
                      suggestion.level == null ? "AI 建议：—" : `AI 建议：L${suggestion.level}`,
                      suggestion.reason || "—",
                      suggestion.confidence == null
                        ? "把握度：—"
                        : `把握度：${Math.round(Number(suggestion.confidence) * 100)}%`,
                    ].join("\n")
                    : "";
                  const kpTitle = [
                    item.kp_main || "未标",
                    actionableReason(item.kp_suggest_reason),
                  ].filter(Boolean).join("\n");
                  const levelValue = isValidLevel(item.level) ? Number(item.level) : "";
                  return (
                    <React.Fragment key={item.line}>
                      <tr
                        className={`import-preview-row is-${item.status}`}
                        data-import-line={item.line}
                      >
                        <td>
                          <input type="checkbox" disabled={!preview.token || aiBusy}
                            checked={selectedLines.includes(item.line)}
                            onChange={() => toggleLine(item.line)} />
                        </td>
                        <td>
                          <button type="button" className="btn btn-sm btn-quiet"
                            aria-expanded={expanded}
                            onClick={() => toggleExpanded(item.line)}>
                            {expanded ? "收起" : "展开"}
                          </button>
                        </td>
                        <td className="num" title={noteText || undefined}>
                          {item.line}
                        </td>
                        <td>
                          <span
                            className={`import-status is-${item.status}`}
                            title={rejected ? (noteText || "题干或公式异常") : undefined}
                          >
                            {statusText}
                          </span>
                        </td>
                        <td className="num" title={item.qid || undefined}>{item.qid || "—"}</td>
                        <td title={item.stem || undefined}>
                          <TableFormula text={item.stem || "—"} />
                        </td>
                        <td title={answerText || "暂无答案"}>
                          {answerText ? (
                            <span className="import-solution-cell">
                              <TableFormula text={answerText} />
                            </span>
                          ) : (
                            <span className="import-solution-empty">暂无答案</span>
                          )}
                        </td>
                        <td title={solutionText || "暂无解析"}>
                          {solutionCount > 0 ? (
                            <span className="import-solution-cell">
                              <TableFormula text={solutionSteps[0]} />
                            </span>
                          ) : (
                            <div className="import-solution-empty">
                              <button type="button"
                                className="btn btn-sm btn-quiet import-generate-solution"
                                disabled={busy || aiBusy || !preview.token}
                                onClick={() => generateSolutionsForLines([item.line])}>
                                AI 生成解析
                              </button>
                            </div>
                          )}
                        </td>
                        <td title={kpTitle}>
                          <div className="import-table-control import-kp-cell">
                            <KpCombobox
                              value={item.kp_main || ""}
                              options={knowledgePoints}
                              disabled={rejected || !preview.token || aiBusy}
                              title={kpTitle}
                              onChange={(value) => setItemKp(item.line, value)}
                            />
                          </div>
                        </td>
                        <td>
                          <div className="import-table-control import-level-cell">
                            <select className="input import-level-select" value={levelValue}
                              title={suggestionTitle || actionableReason(item.reason) || "未标"}
                              disabled={rejected || !preview.token || aiBusy}
                              onChange={(e) => setItemLevel(item.line, e.target.value)}>
                              <option value="">未标</option>
                              {LEVELS.map((level) => <option key={level} value={level}>L{level}</option>)}
                            </select>
                            {suggestion?.level != null && item.ai_level_applied && (
                              <span className="import-ai-tag" title={suggestionTitle}>AI</span>
                            )}
                          </div>
                        </td>
                        <td className="import-row-marker-cell">
                          {!rejected && (
                            complete ? (
                              <span
                                className="import-complete-mark"
                                title={markerTitle}
                                aria-label={markerTitle}
                              >
                                ✓
                              </span>
                            ) : (
                              <span
                                className="import-note-dot"
                                title={markerTitle}
                                aria-label={markerTitle}
                              />
                            )
                          )}
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="import-preview-card-row">
                          <td colSpan={11}>
                            <PreviewCard
                              item={item}
                              fixed={fixedFormulaLines.includes(item.line)}
                              fixMessage={latexFixMessages[item.line] || ""}
                              onFieldChange={setItemField}
                            />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="import-pagination" aria-label="预览分页">
            <button type="button" className="btn btn-sm btn-quiet"
              disabled={currentPreviewPage <= 1}
              onClick={() => setPreviewPage((page) => Math.max(1, page - 1))}>
              上一页
            </button>
            <span className="import-pagination-separator">｜</span>
            <span className="import-pagination-info">
              第 {currentPreviewPage}/{previewPageCount} 页（共 {preview.items.length} 题）
            </span>
            <span className="import-pagination-separator">｜</span>
            <button type="button" className="btn btn-sm btn-quiet"
              disabled={currentPreviewPage >= previewPageCount}
              onClick={() => setPreviewPage((page) => Math.min(previewPageCount, page + 1))}>
              下一页
            </button>
          </div>

          <div className="import-preview-actions import-confirm-actions">
            <button type="button" className="btn btn-quiet" disabled={!preview.token || aiBusy}
              onClick={() => setSelectedLines(allPreviewLines)}>
              全选所有题目（{allPreviewLines.length} 道）
            </button>
            <button type="button" className="btn btn-quiet" disabled={!preview.token || aiBusy}
              onClick={() => setSelectedLines(selectableLines)}>
              全选可入库（{selectableLines.length} 道）
            </button>
            <button type="button" className="btn btn-quiet" disabled={!preview.token || aiBusy}
              onClick={() => setSelectedLines(completeLines)}>
              只选完整题（{completeLines.length} 道）
            </button>
            <button type="button" className="btn btn-quiet" disabled={aiBusy}
              onClick={() => setSelectedLines([])}>
              全不选
            </button>
            <button type="button" className="btn btn-quiet" disabled={aiBusy} onClick={cancelPreview}>取消</button>
            {commitInfo?.ok > 0 && (
              <span className="sm" style={{ color: "var(--ok)", display: "inline-flex", alignItems: "center", gap: 6 }}>
                已入库 {commitInfo.ok} 道
                {commitInfo.queued > 0 ? `，已进审核队列 ${commitInfo.queued} 道` : ""}
                {commitInfo.skipped > 0 ? `，跳过 ${commitInfo.skipped} 道` : ""}
                {" · "}
                {commitInfo.undone ? (
                  `已撤销 ${commitInfo.removed} 道`
                ) : (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={undoImport}>
                    撤销本批
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-primary" onClick={finishImport}>
                  完成，返回题库
                </button>
              </span>
            )}
            <button type="button" className="btn btn-primary import-confirm-button"
              disabled={busy || aiBusy || !preview.token}
              onClick={confirmImport}>
              确认入库（{selectedLines.length} 道）
            </button>
          </div>
        </div>
      )}

      {!isStudentMode && (
        <div className="import-admin-cards" aria-label="运营工具">
          {(!isTeacherView || adminUnlocked) && (
            <Link className="import-admin-card" to="/admin/token">
              <span className="import-admin-card-icon" aria-hidden="true">✦</span>
              <span className="import-admin-card-copy">
                <strong>修改管理员口令</strong>
                <span>更换运营入口口令，改动立即生效</span>
              </span>
              <span className="import-admin-card-arrow" aria-hidden="true">›</span>
            </Link>
          )}
          {(!isTeacherView || adminUnlocked) && (
            <>
              <Link className="import-admin-card" to="/admin/teacher-new">
                <span className="import-admin-card-icon" aria-hidden="true">＋</span>
                <span className="import-admin-card-copy">
                  <strong>新建教师账号</strong>
                  <span>为老师创建登录账号和初始密码</span>
                </span>
                <span className="import-admin-card-arrow" aria-hidden="true">›</span>
              </Link>
              <Link className="import-admin-card" to="/admin/question-new">
                <span className="import-admin-card-icon" aria-hidden="true">∑</span>
                <span className="import-admin-card-copy">
                  <strong>手工加一道题</strong>
                  <span>临时补题、纠错后直接入库</span>
                </span>
                <span className="import-admin-card-arrow" aria-hidden="true">›</span>
              </Link>
            </>
          )}
          <div className="import-admin-more" ref={moreMenuRef}>
            <button
              type="button"
              className={`import-admin-card import-admin-more-trigger${moreOpen ? " is-open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              aria-controls="import-more-menu"
              onClick={() => setMoreOpen((open) => !open)}
            >
              <span className="import-admin-card-icon" aria-hidden="true">⋯</span>
              <span className="import-admin-card-copy">
                <strong>更多 ▾</strong>
                <span>导出题库或进入审核队列</span>
              </span>
            </button>
            {moreOpen && (
              <div className="import-admin-menu" id="import-more-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  disabled={!!exporting}
                  onClick={() => {
                    setMoreOpen(false);
                    downloadExport("json");
                  }}
                >
                  {exporting === "json" ? "导出中…" : "导出 JSON（整库备份，可再导入）"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!!exporting}
                  onClick={() => {
                    setMoreOpen(false);
                    downloadExport("csv");
                  }}
                >
                  {exporting === "csv" ? "导出中…" : "导出 CSV（Excel 查看/批量改）"}
                </button>
                <Link role="menuitem" to="/admin/review" onClick={() => setMoreOpen(false)}>
                  审核队列
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
