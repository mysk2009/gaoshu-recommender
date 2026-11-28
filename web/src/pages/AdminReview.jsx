import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import { clearAdminToken, getAdminToken, getLlm, subscribeAdmin } from "../lib/store";
import Formula from "../components/Formula";
import DifficultyBar from "../components/DifficultyBar";
import AuthExpiredNotice from "../components/AuthExpiredNotice";
import KpCombobox from "../components/KpCombobox";
import {
  mixedFormulaDelimiters,
  parseFormulaParts,
  plainMathFallback,
  renderLatex,
} from "../lib/latex";

const stepLabel = (index) => index < 20 ? String.fromCharCode(0x2460 + index) : `${index + 1}.`;

const REVIEW_JSON_FIELDS = ["id", "stem", "answer", "solution", "level", "kp_main", "kp_rel", "kp_list"];
const REVIEW_PATCH_FIELDS = ["stem", "answer", "solution", "level", "kp_main", "kp_rel"];
const LATEX_COMMAND_RE = /\\[A-Za-z]+|\\[,;:!]/;

function countUnescapedDollars(value) {
  const text = String(value || "");
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== "$") continue;
    let slashCount = 0;
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) slashCount += 1;
    if (slashCount % 2 === 0) count += 1;
  }
  return count;
}

function formulaNeedsRepair(text, { display = false } = {}) {
  const source = String(text || "");
  if (!source.trim()) return false;
  if (display) {
    if (!source.startsWith("$$") || !source.endsWith("$$")) return true;
    const inner = source.slice(2, -2);
    if (!inner.trim() || inner.includes("$$")) return true;
    return !renderLatex(inner, true).ok;
  }
  const dollars = countUnescapedDollars(source);
  if (dollars % 2) return true;
  if (source.includes("$$")) return true;
  if (!dollars && LATEX_COMMAND_RE.test(source)) return true;
  if (/\\(?:frac|dfrac|tfrac)\s*(?!\{)/.test(source)) return true;
  if (/\\(?:sqrt)\s*(?!\{|\s*\[)/.test(source)) return true;
  const formulaParts = parseFormulaParts(source).filter((part) => part.type === "formula");
  if (dollars && formulaParts.length === 0) return true;
  return formulaParts.some((part) => !renderLatex(part.tex, part.display).ok);
}

function prepareReviewInlineMath(text) {
  return String(text || "").replace(/\$(?!\$)([^$\n]+?)\$(?!\$)/g, (match, body) => {
    if (parseFormulaParts(match).some((part) => part.type === "formula")) return match;
    if (/^[A-Za-z0-9,\s]+$/.test(body)) {
      return `$${body.replace(/,(?!\\)/g, ",\\,")}$`;
    }
    return match;
  });
}

function readableFormulaFallback(text) {
  return plainMathFallback(String(text || "").replace(/\$\$/g, "$"))
    .replace(/\\[A-Za-z]+/g, (command) => command.slice(1))
    .replace(/[\\$]+/g, "");
}

function tokenizeReviewText(input) {
  const lines = String(input || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const tokens = [];
  const textLines = [];
  let display = null;

  const flushText = () => {
    if (!textLines.length) return;
    const text = textLines.join("\n").trim();
    if (text) tokens.push({ type: "text", text });
    textLines.length = 0;
  };

  lines.forEach((line) => {
    let rest = line;
    while (rest) {
      if (display === null) {
        const open = rest.indexOf("$$");
        if (open < 0) {
          const content = rest.trim();
          if (content) textLines.push(content);
          break;
        }
        const prefix = rest.slice(0, open).trim();
        if (prefix) textLines.push(prefix);
        flushText();
        display = "";
        rest = rest.slice(open + 2);
        continue;
      }

      const close = rest.indexOf("$$");
      if (close < 0) {
        display += `${display ? "\n" : ""}${rest}`;
        break;
      }
      display += rest.slice(0, close);
      tokens.push({ type: "display", text: `$$${display}$$` });
      display = null;
      rest = rest.slice(close + 2);
    }
  });

  if (display !== null) tokens.push({ type: "bad-display", text: display });
  flushText();
  return tokens;
}

/** 行里几乎只有公式（中文很少）时把长公式升级成独立公式块，避免长分式被压成小号行内。 */
function promoteDisplayLine(line) {
  const text = String(line || "").trim();
  if (!text || text.includes("$$")) return "";
  const chinese = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  if (chinese > 8) return "";
  let promoted = false;
  const out = text.replace(/\$([^$]{20,})\$/g, (match, body) => {
    if (formulaNeedsRepair(match)) return match;
    promoted = true;
    return `$$${body}$$`;
  });
  return promoted ? out : "";
}

/** 统计未转义的 $ 个数（$$ 记作一个 display 对）。奇数说明公式被切断了。 */
function hasBrokenDollars(text) {
  const body = String(text || "");
  let singles = 0;
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] !== "$") continue;
    let backslashes = 0;
    for (let k = i - 1; k >= 0 && body[k] === "\\"; k -= 1) backslashes += 1;
    if (backslashes % 2) continue;
    if (body[i + 1] === "$") { i += 1; continue; }
    singles += 1;
  }
  return singles % 2 === 1;
}

function RepairMark() {
  return (
    <span
      className="xs"
      title="这条公式暂时无法安全渲染，已改为可读文本"
      style={{
        marginLeft: 6, padding: "0 4px", borderRadius: 4, border: "1px solid var(--line)",
        color: "var(--ink-3)", opacity: 0.72, whiteSpace: "nowrap",
      }}
    >
      公式待修
    </span>
  );
}

function stepNeedsPlainText(tokens) {
  return tokens.some((token) => {
    if (token.type === "bad-display") return true;
    if (token.type !== "text") return false;
    return token.text.split("\n").some((row) => {
      const line = row.trim();
      if (!line || !line.includes("$")) return false;
      return formulaNeedsRepair(prepareReviewInlineMath(line));
    });
  });
}

const ReviewFormulaText = memo(function ReviewFormulaText({ text }) {
  const preTokens = useMemo(() => tokenizeReviewText(text), [text]);
  if (hasBrokenDollars(text) || stepNeedsPlainText(preTokens)) {
    const plain = readableFormulaFallback(text);
    if (!plain.trim()) return null;
    return (
      <span style={{ display: "block", color: "var(--ink-2)", wordBreak: "break-word" }}>
        {plain}
        <RepairMark />
      </span>
    );
  }
  const tokens = preTokens;
  if (!tokens.length) return null;
  return (
    <span style={{ display: "grid", gap: 5, minWidth: 0 }}>
      {tokens.map((token, index) => {
        if (token.type === "display") {
          if (formulaNeedsRepair(token.text, { display: true })) {
            return (
              <span key={index} style={{ display: "block", color: "var(--ink-3)", opacity: 0.82 }}>
                {readableFormulaFallback(token.text)}
              </span>
            );
          }
          return (
            <span key={index} style={{ display: "block", minWidth: 0 }}>
              <Formula text={token.text} block />
            </span>
          );
        }

        const inlineText = prepareReviewInlineMath(token.text);
        if (token.type === "bad-display" || formulaNeedsRepair(inlineText)) {
          return (
            <span key={index} style={{ display: "block", color: "var(--ink-3)", opacity: 0.82 }}>
              {readableFormulaFallback(inlineText)}
            </span>
          );
        }
        const chunks = [];
        let pending = [];
        const flushPending = () => {
          if (!pending.length) return;
          chunks.push({ display: false, text: pending.join(" ") });
          pending = [];
        };
        inlineText.split("\n").map((row) => row.trim()).filter(Boolean).forEach((row) => {
          const promoted = promoteDisplayLine(row);
          if (promoted) {
            flushPending();
            chunks.push({ display: true, text: promoted });
          } else {
            pending.push(row);
          }
        });
        flushPending();
        return (
          <span key={index} style={{ display: "block", minWidth: 0 }}>
            <span style={{ display: "grid", gap: 6 }}>
              {chunks.map((chunk, chunkIndex) => (
                <span key={chunkIndex} style={{ display: "block", minWidth: 0 }}>
                  {chunk.display
                    ? <Formula text={chunk.text} block />
                    : (chunk.text.includes("$") ? <Formula text={chunk.text} /> : chunk.text)}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
});

function reviewQuestionJson(question) {
  if (!question) return "{}";
  const payload = {};
  REVIEW_JSON_FIELDS.forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(question, field)) {
      payload[field] = question[field];
    }
  });
  payload.id = question.id;
  payload.stem = String(question.stem || "");
  payload.answer = String(question.answer || "");
  payload.solution = Array.isArray(question.solution) ? question.solution : [];
  payload.level = Number(question.level ?? 2);
  payload.kp_main = question.kp_main ?? "";
  return JSON.stringify(payload, null, 2);
}

function reviewQuestionDraft(question) {
  return {
    stem: String(question?.stem || ""),
    answer: String(question?.answer || ""),
    solution: (Array.isArray(question?.solution) ? question.solution : []).join("\n"),
    kp_main: String(question?.kp_main || ""),
    level: Number(question?.level ?? 2),
  };
}

function splitSolutionSentences(value) {
  const source = Array.isArray(value) ? value.join("") : String(value || "");
  const steps = [];
  let current = "";
  let delimiter = "";

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === "$") {
      const paired = source[index + 1] === "$";
      const token = paired ? "$$" : "$";
      if (!delimiter) delimiter = token;
      else if (delimiter === token) delimiter = "";
      current += token;
      if (paired) index += 1;
      continue;
    }
    if (!delimiter && (character === "\n" || character === "。" || character === "；")) {
      if (character !== "\n") current += character;
      if (current.trim()) steps.push(current.trim());
      current = "";
      continue;
    }
    current += character;
  }
  if (current.trim()) steps.push(current.trim());
  return steps;
}

function changeValue(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? null);
  const compact = String(text || "").replace(/\s+/g, " ").trim() || "（空）";
  return compact.length > 60 ? `${compact.slice(0, 60)}…` : compact;
}

function parseReviewJsonDraft(text, question) {
  let draft;
  try {
    draft = JSON.parse(text);
  } catch (error) {
    return { error: `JSON 解析失败：${error.message}` };
  }
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
    return { error: "JSON 顶层必须是一个题目对象" };
  }

  const unsupported = Object.keys(draft).filter((field) => !REVIEW_JSON_FIELDS.includes(field));
  if (unsupported.length) {
    return { error: `这些字段不在当前题 JSON 范围内：${unsupported.join("、")}` };
  }
  if (String(draft.id ?? "") !== String(question.id)) {
    return { error: "id 是题目定位字段，不能在这里修改" };
  }
  if (typeof draft.stem !== "string" || !draft.stem.trim()) {
    return { error: "stem 必须是非空字符串" };
  }
  if (typeof draft.answer !== "string") {
    return { error: "answer 必须是字符串" };
  }
  if (!Array.isArray(draft.solution) || !draft.solution.length) {
    return { error: "solution 必须是非空字符串数组" };
  }
  if (draft.solution.some((step) => typeof step !== "string")) {
    return { error: "solution 的每一步都必须是字符串" };
  }
  const level = Number(draft.level);
  if (!Number.isInteger(level) || level < 0 || level > 5) {
    return { error: "level 必须是 0 到 5 的整数" };
  }
  if (draft.kp_main !== null && typeof draft.kp_main !== "string") {
    return { error: "kp_main 必须是字符串或 null" };
  }

  const hasKpRel = Object.prototype.hasOwnProperty.call(draft, "kp_rel");
  const hasKpList = Object.prototype.hasOwnProperty.call(draft, "kp_list");
  if (
    hasKpRel && hasKpList
    && JSON.stringify(draft.kp_rel) !== JSON.stringify(draft.kp_list)
  ) {
    return { error: "kp_rel 与 kp_list 指向同一字段，不能同时填不同值" };
  }
  const related = hasKpRel ? draft.kp_rel : hasKpList ? draft.kp_list : undefined;
  if (
    related !== undefined
    && (!Array.isArray(related) || related.some((item) => typeof item !== "string"))
  ) {
    return { error: "kp_rel / kp_list 必须是字符串数组" };
  }

  const normalized = {
    ...draft,
    level,
    ...(related !== undefined ? { kp_rel: related } : {}),
  };
  const current = JSON.parse(reviewQuestionJson(question));
  const changes = REVIEW_PATCH_FIELDS
    .filter((field) => JSON.stringify(current[field]) !== JSON.stringify(normalized[field]))
    .map((field) => ({
      field,
      before: current[field],
      after: normalized[field],
    }));
  const patch = Object.fromEntries(changes.map((change) => [change.field, change.after]));
  return { draft: normalized, patch, changes };
}

const exportStamp = () => {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
};

export default function AdminReview() {
  const { toast, authExpired, user } = useApp();
  const navigate = useNavigate();
  const [token, setToken] = useState(getAdminToken());
  const canLoad = Boolean(token.trim()) || Boolean(
    user && (user.role === "teacher" || user.role === "student"),
  );
  useEffect(() => subscribeAdmin(() => setToken(getAdminToken())), []);
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [errExpired, setErrExpired] = useState(false);
  const [idx, setIdx] = useState(0);
  const [note, setNote] = useState("");
  const [fixOpen, setFixOpen] = useState(false);
  const [sel, setSel] = useState([]);
  const [sugg, setSugg] = useState([]);
  const [tagBusy, setTagBusy] = useState(false);
  const [deleted, setDeleted] = useState([]);
  const [rejected, setRejected] = useState([]);
  const [rejectedSel, setRejectedSel] = useState([]);
  const [delimiterPreview, setDelimiterPreview] = useState(null);
  const [delimiterBusy, setDelimiterBusy] = useState("");
  const [batchBusy, setBatchBusy] = useState(null);
  const [batchNotice, setBatchNotice] = useState(null);
  const [toolBusy, setToolBusy] = useState("");
  const [formatPreview, setFormatPreview] = useState(null);
  const [solutionPreview, setSolutionPreview] = useState(null);
  const [solutionAnswerPreview, setSolutionAnswerPreview] = useState("");
  const [showAllItems, setShowAllItems] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [bulkOpsOpen, setBulkOpsOpen] = useState(false);
  const [rejectedOpsOpen, setRejectedOpsOpen] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [jsonChanges, setJsonChanges] = useState([]);
  const [jsonError, setJsonError] = useState("");
  const [jsonSaving, setJsonSaving] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDraft, setManualDraft] = useState(() => reviewQuestionDraft(null));
  const [manualError, setManualError] = useState("");
  const [manualSaving, setManualSaving] = useState(false);
  const [kpOptions, setKpOptions] = useState([]);
  const [kpLoading, setKpLoading] = useState(true);
  const [kpLoadError, setKpLoadError] = useState("");
  const [kpReload, setKpReload] = useState(0);
  const aiMenuRef = useRef(null);
  const bulkOpsMenuRef = useRef(null);
  const rejectedOpsMenuRef = useRef(null);
  const batchRunningRef = useRef(false);
  const loadedIdentityRef = useRef("");
  const llm = getLlm();
  const hasAiKey = Boolean(String(llm.key || "").trim());

  useEffect(() => {
    let alive = true;
    setKpLoading(true);
    setKpLoadError("");
    api.topics()
      .then((result) => {
        if (!alive) return;
        const fromTree = (result?.chapters || []).flatMap((chapter) => (
          (chapter.children || []).flatMap((section) => (
            (section.kps || []).map((item) => (
              typeof item === "string" ? item : item?.kp
            ))
          ))
        ));
        const fromCounts = (result?.kps || []).map((item) => (
          typeof item === "string" ? item : item?.kp
        ));
        const options = [...new Set([...fromTree, ...fromCounts].filter(Boolean))].sort(
          (left, right) => left.localeCompare(right, "zh-CN"),
        );
        setKpOptions(options);
        if (!options.length) setKpLoadError("接口没有返回知识点");
      })
      .catch((error) => {
        if (!alive) return;
        setKpOptions([]);
        setKpLoadError(error?.message || "读取知识点失败");
      })
      .finally(() => {
        if (alive) setKpLoading(false);
      });
    return () => { alive = false; };
  }, [kpReload]);

  const load = async (resetPosition = true) => {
    setErr(""); setErrExpired(false);
    try {
      const [r, d, j] = await Promise.all([
        api.adminQueue(token.trim()),
        api.adminDeleted(token.trim()),
        api.adminRejected(token.trim()),
      ]);
      const rejectedItems = j.items || [];
      const rejectedIds = new Set(rejectedItems.map((item) => item.id));
      setData(r);
      setDeleted(d.items || []);
      setRejected(rejectedItems);
      setRejectedSel((current) => current.filter((id) => rejectedIds.has(id)));
      if (resetPosition) setIdx(0);
      return r;
    } catch (e) {
      setErr(
        user?.role === "student" && e.status === 403
          ? "学生请从「修改我的题库」查看自己导入的题"
          : e.message,
      );
      setErrExpired(api.isAuthExpired(e));
      return null;
    }
  };

  useEffect(() => {
    if (canLoad) return;
    loadedIdentityRef.current = "";
    setData(null);
    setDeleted([]);
    setRejected([]);
    setRejectedSel([]);
    setDelimiterPreview(null);
    setDelimiterBusy("");
    setBatchBusy(null);
    setBatchNotice(null);
    batchRunningRef.current = false;
    setSel([]);
    setSugg([]);
    setFormatPreview(null);
    setSolutionPreview(null);
    setAiOpen(false);
    setBulkOpsOpen(false);
    setRejectedOpsOpen(false);
    setJsonOpen(false);
    setJsonText("");
    setJsonChanges([]);
    setJsonError("");
    setManualOpen(false);
    setManualError("");
    setManualSaving(false);
    setManualDraft(reviewQuestionDraft(null));
    setNote("");
    setFixOpen(false);
    setIdx(0);
    setErr("");
    setErrExpired(false);
  }, [canLoad]);

  useEffect(() => {
    if (!canLoad) return;
    const identity = `${token.trim()}|${user?.user_id || ""}|${user?.role || ""}`;
    if (loadedIdentityRef.current === identity) return;
    loadedIdentityRef.current = identity;
    load();
  }, [canLoad, token, user?.user_id, user?.role]);

  useEffect(() => {
    if (!aiOpen && !bulkOpsOpen && !rejectedOpsOpen) return undefined;
    const closeOnOutside = (event) => {
      if (aiOpen && !aiMenuRef.current?.contains(event.target)) setAiOpen(false);
      if (bulkOpsOpen && !bulkOpsMenuRef.current?.contains(event.target)) setBulkOpsOpen(false);
      if (rejectedOpsOpen && !rejectedOpsMenuRef.current?.contains(event.target)) {
        setRejectedOpsOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setAiOpen(false);
        setBulkOpsOpen(false);
        setRejectedOpsOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [aiOpen, bulkOpsOpen, rejectedOpsOpen]);

  const restoreDeleted = async (qid) => {
    try {
      await api.undeleteQuestion(qid, api.editorHeaders(token.trim()));
      toast("已恢复");
      await load();
    } catch (e) { toast(e.message); }
  };

  const removeQuestion = async (qid) => {
    if (!window.confirm("彻底删除后无法恢复，相关作答、折叠和练习理由也会清除。继续吗？")) return;
    try {
      await api.hardDeleteQuestion(qid, api.editorHeaders(token.trim()));
      toast("已彻底删除");
      await load();
    } catch (e) { toast(e.message); }
  };

  const act = async (action, options = {}) => {
    const q = data && data.items[idx];
    if (!q) return false;
    const reviewNote = String(options.reviewNote ?? note).trim();
    if (action === "fix" && !reviewNote) return false;
    let patchSaved = false;
    try {
      if (options.patch && Object.keys(options.patch).length) {
        await api.patchQuestion(q.id, options.patch, api.editorHeaders(token.trim()));
        patchSaved = true;
      }
      await api.adminReview({ question_id: q.id, action, note: reviewNote }, token.trim());
      toast(options.message || {
        pass: "已通过审核。学生要等你在「发布到云端」发布并刷新后才能看到。",
        fix: "已标记为要改，仍在待审队列",
        reject: "已退回，已从队列移出（可在「已退回」里恢复）",
      }[action]);
      setNote("");
      setFixOpen(false);
      const next = await load(false);
      if (next) setIdx(Math.min(idx, Math.max(0, (next.items || []).length - 1)));
      return true;
    } catch (e) {
      if (patchSaved) await load(false);
      toast(patchSaved ? `题目内容已保存，但审核状态更新失败：${e.message}` : e.message);
      return false;
    }
  };

  const restoreRejected = async (qid) => {
    try {
      await api.adminReview({ question_id: qid, action: "pending", note: "" }, token.trim());
      toast("已恢复待审");
      await load();
    } catch (e) { toast(e.message); }
  };

  const runBatch = async (kind, ids, action) => {
    if (!ids.length || batchRunningRef.current) return null;
    batchRunningRef.current = true;
    setBatchNotice(null);
    const failures = [];
    let succeeded = 0;
    setBatchBusy({ kind, done: 0, total: ids.length });
    try {
      for (let index = 0; index < ids.length; index += 1) {
        setBatchBusy({ kind, done: index + 1, total: ids.length });
        try {
          await action(ids[index]);
          succeeded += 1;
        } catch (e) {
          failures.push({ id: ids[index], message: e.message || "请求失败" });
        }
      }
    } finally {
      batchRunningRef.current = false;
      setBatchBusy(null);
    }
    return { succeeded, failures };
  };

  const finishBatch = async (scope, result, verb, clearSelection) => {
    if (!result) return;
    const failureCount = result.failures.length;
    const failureIds = result.failures.map((item) => item.id).join("、");
    const failureText = failureCount
      ? `失败题号：${result.failures.map((item) => `${item.id}（${item.message}）`).join("；")}`
      : "";
    toast(
      `${verb} ${result.succeeded} 道（失败 ${failureCount} 道）`
      + (failureIds ? `；失败题号：${failureIds}` : ""),
    );
    setBatchNotice(failureText ? { scope, text: failureText } : null);
    clearSelection();
    await load();
  };

  const doBulkApprove = async () => {
    const ids = [...sel];
    if (!ids.length || batchRunningRef.current) return;
    if (!window.confirm(`确定把这 ${ids.length} 道全部通过？通过只是审核完成，学生要等你发布到云端之后才能看到。`)) return;
    const result = await runBatch(
      "approve",
      ids,
      (id) => api.adminReview({ question_id: id, action: "pass", note: "" }, token.trim()),
    );
    await finishBatch("queue", result, "已通过", () => setSel([]));
  };

  const doBulkReject = async () => {
    const ids = [...sel];
    if (!ids.length || batchRunningRef.current) return;
    if (!window.confirm(`确定把这 ${ids.length} 道退回到「已退回」？`)) return;
    const result = await runBatch(
      "reject",
      ids,
      (id) => api.adminReview({ question_id: id, action: "reject", note: "" }, token.trim()),
    );
    await finishBatch("queue", result, "已退回", () => setSel([]));
  };

  const doBulkSoftDelete = async () => {
    const ids = [...sel];
    if (!ids.length || batchRunningRef.current) return;
    if (!window.confirm(`确定删除这 ${ids.length} 道？会移入「已删除」，之后还能恢复。`)) return;
    const headers = api.editorHeaders(token.trim());
    const result = await runBatch(
      "soft-delete",
      ids,
      (id) => api.softDeleteQuestion(id, headers),
    );
    await finishBatch("queue", result, "已删除", () => setSel([]));
  };

  const doBulkRestore = async () => {
    const ids = [...rejectedSel];
    if (!ids.length || batchRunningRef.current) return;
    if (!window.confirm(`确定把这 ${ids.length} 道恢复为待审？`)) return;
    const result = await runBatch(
      "restore",
      ids,
      (id) => api.adminReview({ question_id: id, action: "pending", note: "" }, token.trim()),
    );
    await finishBatch("rejected", result, "已恢复", () => setRejectedSel([]));
  };

  const doBulkHardDelete = async () => {
    const ids = [...rejectedSel];
    if (!ids.length || batchRunningRef.current) return;
    if (!window.confirm(
      `确定彻底删除这 ${ids.length} 道？彻底删除后无法恢复，且会一并清掉这些题的作答记录。`,
    )) return;
    if (!window.confirm(
      "再次确认：彻底删除后无法恢复，且会一并清掉这些题的作答记录。继续执行？",
    )) return;
    const headers = api.editorHeaders(token.trim());
    const result = await runBatch(
      "hard-delete",
      ids,
      (id) => api.hardDeleteQuestion(id, headers),
    );
    await finishBatch("rejected", result, "已彻底删除", () => setRejectedSel([]));
  };

  const previewFormulaDelimiterRepair = async () => {
    if (delimiterBusy || batchRunningRef.current) return;
    const ids = rejectedSel.length
      ? [...rejectedSel]
      : rejected.map((item) => item.id);
    if (!ids.length) {
      toast("没有已退回的题目可修复");
      return;
    }
    setDelimiterBusy("preview");
    setDelimiterPreview(null);
    try {
      const result = await api.adminFormulaDelimiterPreview(ids, token.trim());
      setDelimiterPreview({ ...result, ids, applied: false });
      toast(
        `预检 ${result.selected_count} 道：`
        + `${result.content_changed_count} 道需改公式定界符，`
        + `${result.promotable_count} 道可转为可渲染`,
      );
    } catch (error) {
      toast(error.message);
    } finally {
      setDelimiterBusy("");
    }
  };

  const applyFormulaDelimiterRepair = async () => {
    if (!delimiterPreview || delimiterBusy || batchRunningRef.current) return;
    const ids = delimiterPreview.ids || [];
    const expected = Object.fromEntries(
      (delimiterPreview.items || []).map((item) => [item.id, item.updated_at]),
    );
    if (!window.confirm(
      `确认把预检的 ${ids.length} 道写回题库？`
      + "只会改 \\(...\\) 定界符并重新计算 proof_state，"
      + "无法通过 KaTeX 的题会继续保留为 rejected。",
    )) return;
    setDelimiterBusy("repair");
    try {
      const result = await api.adminFormulaDelimiterRepair(
        { ids, expected },
        token.trim(),
      );
      setDelimiterPreview({ ...result, ids, applied: true });
      toast(
        `已写库 ${result.saved_count} 道：`
        + `${result.content_changed_count} 道改了定界符，`
        + `${result.promotable_count} 道转为 rendered，`
        + `${result.still_rejected_count} 道仍为 rejected`,
      );
      setRejectedSel([]);
      await load(false);
    } catch (error) {
      if (error.status === 409) setDelimiterPreview(null);
      toast(error.message);
    } finally {
      setDelimiterBusy("");
    }
  };

  const toggle = (id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const toggleRejected = (id) => setRejectedSel((current) => (
    current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
  ));


  const doTag = async () => {
    if (tagBusy || batchRunningRef.current) return;
    const currentLlm = getLlm();
    if (!String(currentLlm.key || "").trim()) {
      toast("先在「设置」→「AI 用的 Key」填写 API Key；也可以改用「可视化编辑」手动改题");
      setSugg([]);
      return;
    }
    setTagBusy(true);
    try {
      const r = await api.autotag(
        { ids: sel.length ? sel : undefined, limit: 50, rounds: 2 },
        token.trim(),
        currentLlm,
      );
      if (r.fallback) { toast(r.message); setSugg([]); }
      else { setSugg(r.items || []); toast(`给出 ${(r.items || []).length} 条建议（还没写入库）`); }
    } catch (e) { toast(e.message); } finally { setTagBusy(false); }
  };

  const doBulkFormat = async () => {
    const ids = [...sel];
    if (!ids.length) {
      toast("先勾选要处理的题");
      return;
    }
    if (batchRunningRef.current) return;

    batchRunningRef.current = true;
    setBatchNotice(null);
    setFormatPreview(null);
    const previews = [];
    const failures = [];
    const itemsById = new Map((data?.items || []).map((item) => [item.id, item]));
    setBatchBusy({ kind: "bulk-format", done: 0, total: ids.length });
    try {
      for (let index = 0; index < ids.length; index += 1) {
        const id = ids[index];
        setBatchBusy({ kind: "bulk-format", done: index + 1, total: ids.length });
        const item = itemsById.get(id);
        if (!item) {
          failures.push({ id, message: "当前队列中找不到该题" });
          continue;
        }
        try {
          const result = await api.adminFormatOne({
            id: item.id,
            stem: item.stem,
            answer: item.answer || "",
            solution: item.solution || [],
          }, token.trim());
          previews.push({ ...result, id: item.id });
        } catch (error) {
          failures.push({ id, message: error.message || "请求失败" });
        }
      }
    } finally {
      batchRunningRef.current = false;
      setBatchBusy(null);
    }

    if (previews.length) {
      setFormatPreview({ ...previews[0], batchResults: previews });
    }
    const failureIds = failures.map((item) => item.id).join("、");
    toast(
      `格式预览完成 ${previews.length} 道（失败 ${failures.length} 道）`
      + (failureIds ? `；失败题号：${failureIds}` : ""),
    );
    setBatchNotice(failures.length
      ? {
        scope: "queue",
        text: `格式预览失败题号：${failures.map((item) => `${item.id}（${item.message}）`).join("；")}`,
      }
      : null);
  };

  const mergeSuggestions = (incoming) => {
    setSugg((prev) => {
      const byId = new Map(prev.map((item) => [item.id, item]));
      (incoming || []).forEach((item) => byId.set(item.id, item));
      return [...byId.values()];
    });
  };

  const formatCurrent = async () => {
    const current = data && data.items[idx];
    if (!current || toolBusy) return;
    setToolBusy("format");
    try {
      const result = await api.adminFormatOne({
        id: current.id,
        stem: current.stem,
        answer: current.answer || "",
        solution: current.solution || [],
      }, token.trim());
      setFormatPreview({ ...result, id: current.id });
      const count = (result.changes || []).length;
      toast(`已生成格式预览${count ? `（${count} 处变化）` : ""}`);
    } catch (e) {
      toast(e.message);
    } finally {
      setToolBusy("");
    }
  };

  const tagCurrent = async () => {
    const current = data && data.items[idx];
    if (!current || toolBusy) return;
    const currentLlm = getLlm();
    if (!String(currentLlm.key || "").trim()) {
      toast("先在「设置」→「AI 用的 Key」填写 API Key；也可以改用「可视化编辑」手动改题");
      return;
    }
    setToolBusy("tag");
    try {
      const result = await api.autotag(
        { ids: [current.id], limit: 1, rounds: 2 },
        token.trim(),
        currentLlm,
      );
      if (result.fallback) {
        toast(result.message || "当前没有可用的 AI 打标配置");
        return;
      }
      const items = result.items || [];
      mergeSuggestions(items);
      toast(`已加入 ${items.length} 条 AI 建议`);
    } catch (e) {
      toast(e.message);
    } finally {
      setToolBusy("");
    }
  };

  const generateSolutionCurrent = async () => {
    const current = data && data.items[idx];
    if (!current || toolBusy) return;
    setToolBusy("solution");
    try {
      const result = await api.adminGenerateSolutions([{
        line: current.id,
        stem: current.stem,
        answer: current.answer || "",
        kp_main: current.kp_main || "",
        type: current.type || "",
      }], token.trim(), getLlm());
      const entry = (result.results || []).find((item) => String(item.line) === String(current.id))
        || (result.results || [])[0];
      if (!entry?.ok) throw new Error(entry?.reason || "AI 未返回解析");
      const steps = Array.isArray(entry.solution)
        ? entry.solution
        : String(entry.solution || "").split(/\n+/).filter(Boolean);
      const generatedAnswer = String(entry.answer || "").trim();
      const shouldFillAnswer = !String(current.answer || "").trim()
        && Boolean(generatedAnswer);
      setSolutionPreview(steps);
      setSolutionAnswerPreview(shouldFillAnswer ? generatedAnswer : "");
      toast(shouldFillAnswer
        ? "已生成解析；答案已自动填入"
        : "已生成解析（这道题没有唯一答案）");
    } catch (e) {
      toast(e.message);
    } finally {
      setToolBusy("");
    }
  };

  const eligible = (it) => it && it.agree === true && !it.invalid &&
    Number(it.confidence) >= 0.8 && it.kp_suggest === it.kp_second;

  const adopt = async (items) => {
    try {
      const r = await api.bulkPass(items, token.trim());
      toast(`已采用 ${r.applied_count} 条，跳过 ${r.skipped_count} 条`);
      const applied = new Set(r.applied || []);
      setSugg((s) => s.filter((x) => !applied.has(x.id)));
      await load();
    } catch (e) { toast(e.message); }
  };

  const q = data && data.items[idx];
  const mixedFormulaIssue = q
    ? [
      ["题干", q.stem],
      ["答案", q.answer],
      ["解析", Array.isArray(q.solution) ? q.solution.join("\n") : q.solution],
      ...(q.options || []).map((option, index) => [
        `选项 ${String.fromCharCode(65 + index)}`,
        option,
      ]),
    ].flatMap(([label, text]) => {
      const delimiters = mixedFormulaDelimiters(text);
      if (!delimiters.length) return [];
      return [
        `${label}里的 $...$ 又套了 ${delimiters.join("、")}。`
        + "两套公式定界符混用会让页面显示乱码；请只保留外层的 $...$。",
      ];
    }).join("；")
    : "";

  useEffect(() => {
    setFormatPreview(null);
    setSolutionPreview(null);
    setSolutionAnswerPreview("");
    setManualDraft(reviewQuestionDraft(q));
    setManualError("");
    setNote("");
    setFixOpen(false);
    setJsonOpen(false);
    setJsonText(reviewQuestionJson(q));
    setJsonChanges([]);
    setJsonError("");
  }, [q?.id, q?.updated_at]);

  const openManualEditor = () => {
    if (!q) return;
    if (manualOpen) {
      setManualOpen(false);
      return;
    }
    setManualDraft(reviewQuestionDraft(q));
    setManualError("");
    setManualOpen(true);
  };

  const saveManualQuestion = async () => {
    if (!q || manualSaving) return;
    const stem = String(manualDraft.stem || "");
    const answer = String(manualDraft.answer || "");
    const solution = String(manualDraft.solution || "")
      .split(/\n+/)
      .map((step) => step.trim())
      .filter(Boolean);
    const kp = String(manualDraft.kp_main || "").trim();
    const level = Number(manualDraft.level);
    if (!stem.trim()) {
      setManualError("题干不能为空。");
      return;
    }
    if (!solution.length) {
      setManualError("解析至少要写一步。");
      return;
    }
    if (!Number.isInteger(level) || level < 0 || level > 5) {
      setManualError("难度必须是 L0 到 L5。");
      return;
    }

    const patch = {};
    if (stem !== String(q.stem || "")) patch.stem = stem;
    if (answer !== String(q.answer || "")) patch.answer = answer;
    if (JSON.stringify(solution) !== JSON.stringify(q.solution || [])) patch.solution = solution;
    if (kp !== String(q.kp_main || "")) patch.kp_main = kp || null;
    if (level !== Number(q.level ?? 2)) patch.level = level;
    if (!Object.keys(patch).length) {
      setManualError("");
      toast("没有字段改动，无需保存");
      return;
    }

    setManualError("");
    setManualSaving(true);
    try {
      await api.patchQuestion(q.id, patch, api.editorHeaders(token.trim()));
      toast(`已保存 ${Object.keys(patch).length} 个字段，重新打开仍会看到修改后的内容`);
      setManualOpen(false);
      await load(false);
    } catch (error) {
      setManualError(error.message || "保存失败");
    } finally {
      setManualSaving(false);
    }
  };

  const previewJsonCurrent = () => {
    if (!q) return null;
    const result = parseReviewJsonDraft(jsonText, q);
    if (result.error) {
      setJsonError(result.error);
      setJsonChanges([]);
      return null;
    }
    setJsonError("");
    setJsonChanges(result.changes);
    toast(result.changes.length ? `共 ${result.changes.length} 个字段有改动` : "没有字段改动");
    return result;
  };

  const fixJsonCurrent = async () => {
    if (!q || toolBusy) return;
    setJsonOpen(true);
    const parsed = parseReviewJsonDraft(jsonText, q);
    if (parsed.error) {
      setJsonError(parsed.error);
      setJsonChanges([]);
      return;
    }
    const llm = getLlm();
    if (!llm.key) {
      toast("先在设置里填 AI Key");
      return;
    }

    setJsonError("");
    setToolBusy("json");
    try {
      const draft = parsed.draft;
      const formatted = await api.adminFormatOne({
        stem: draft.stem,
        answer: draft.answer || "",
        solution: draft.solution,
      }, token.trim());
      const repaired = {
        ...draft,
        stem: formatted.stem || draft.stem,
        answer: formatted.answer || "",
        solution: splitSolutionSentences(formatted.solution),
      };
      const fixItems = ["stem", "answer", "solution"].map((field) => ({
        line: q.id,
        field,
        text: field === "solution" ? repaired.solution.join("\n") : repaired[field],
        error: field === "solution"
          ? "修复公式定界和语法；再把解析按完整句意拆成短句，用换行分隔。不得改题意、答案和数值。"
          : "修复公式定界和语法；不得改题意、答案和数值。",
      }));
      const result = await api.adminFixLatex(fixItems, token.trim(), llm);
      const fixes = result.results || [];
      let successCount = 0;
      fixes.forEach((entry) => {
        if (entry?.ok && typeof entry.text === "string" && entry.text.trim()) {
          repaired[entry.field] = entry.field === "solution"
            ? splitSolutionSentences(entry.text)
            : entry.text;
          successCount += 1;
        }
      });
      if (!successCount) {
        const reasons = fixes.map((entry) => entry?.reason).filter(Boolean);
        throw new Error(reasons.join("；") || "AI 没有返回可用的修复结果");
      }
      repaired.solution = splitSolutionSentences(repaired.solution);
      if (!Object.prototype.hasOwnProperty.call(q, "kp_list")) delete repaired.kp_list;
      const nextText = JSON.stringify(repaired, null, 2);
      const nextParsed = parseReviewJsonDraft(nextText, q);
      if (nextParsed.error) throw new Error(`AI 返回的 JSON 不合法：${nextParsed.error}`);
      setJsonText(nextText);
      setJsonChanges(nextParsed.changes);
      toast(`AI 已生成 JSON 预览${successCount < fixItems.length ? "（部分字段修复失败）" : ""}`);
    } catch (error) {
      toast(error.message || "AI 修 JSON 失败");
    } finally {
      setToolBusy("");
    }
  };

  const saveJsonCurrent = async () => {
    if (!q || jsonSaving) return;
    const parsed = parseReviewJsonDraft(jsonText, q);
    if (parsed.error) {
      setJsonError(parsed.error);
      setJsonChanges([]);
      return;
    }
    setJsonError("");
    setJsonChanges(parsed.changes);
    if (!parsed.changes.length) {
      toast("没有字段改动，无需写入");
      return;
    }
    const fields = parsed.changes.map((change) => change.field).join("、");
    const reviewNote = note.trim() || `页内 JSON 修正：${fields}`;
    setJsonSaving(true);
    try {
      const saved = await act("fix", {
        patch: parsed.patch,
        reviewNote,
        message: `已写入 ${parsed.changes.length} 个字段，并标记为要改`,
      });
      if (saved) {
        setJsonText(JSON.stringify(parsed.draft, null, 2));
        setJsonChanges([]);
      }
    } finally {
      setJsonSaving(false);
    }
  };

  const adoptFormatPreview = async () => {
    if (!q || !formatPreview || toolBusy) return;
    setToolBusy("adopt-format");
    try {
      await api.patchQuestion(formatPreview.id || q.id, {
        stem: formatPreview.stem || "",
        answer: formatPreview.answer || "",
        solution: Array.isArray(formatPreview.solution) ? formatPreview.solution : [],
      }, api.editorHeaders(token.trim()));
      toast("已采用格式预览");
      setFormatPreview(null);
      await load(false);
    } catch (error) {
      toast(error.message);
    } finally {
      setToolBusy("");
    }
  };

  const adoptSolutionPreview = async () => {
    if (!q || !solutionPreview || toolBusy) return;
    setToolBusy("adopt-solution");
    try {
      const patch = {
        solution: solutionPreview,
      };
      if (!String(q.answer || "").trim() && solutionAnswerPreview) {
        patch.answer = solutionAnswerPreview;
      }
      await api.patchQuestion(q.id, patch, api.editorHeaders(token.trim()));
      toast(patch.answer
        ? "已采用解析预览；答案已自动填入"
        : "已采用解析预览");
      setSolutionPreview(null);
      setSolutionAnswerPreview("");
      await load(false);
    } catch (error) {
      toast(error.message);
    } finally {
      setToolBusy("");
    }
  };

  const exitAdmin = () => {
    clearAdminToken();
    toast("已退出管理员");
    setToken("");
    navigate("/bank");
  };

  const exportSelected = () => {
    if (sel.length === 0) {
      toast("先勾选要导出的题目");
      return;
    }
    const chosen = (data?.items || []).filter((item) => sel.includes(item.id));
    const rows = chosen.map((item) => ({
      id: item.id,
      stem: item.stem,
      answer: item.answer,
      solution: Array.isArray(item.solution) ? item.solution : [],
      kp_main: item.kp_main,
      level: item.level,
    }));
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `审核导出-${exportStamp()}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    toast(`已导出 ${rows.length} 道`);
  };

  if (authExpired) {
    return <AuthExpiredNotice detail="学生登录态已失效；管理员口令仍保存在本次会话中。" />;
  }

  return (
    <div className="container">
      <div className="label">运营</div>
      <h1 className="h1" style={{ marginTop: 6 }}>审核队列</h1>
      <p className="lead" style={{ marginTop: 8 }}>
        只有「通过」的题才会进学生可见库。左边是原文，右边是渲染结果。
      </p>

      <div className="rule" style={{ margin: "24px 0" }} />

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn" onClick={() => load()}>刷新</button>
        <Link className="btn btn-quiet" to="/admin/import">← 返回运营</Link>
        {token.trim() && (
          <button type="button" className="btn btn-quiet" onClick={exitAdmin}>退出管理员</button>
        )}
      </div>

      {err && (
        <div className="notice" style={{ marginTop: 16, borderLeftColor: "var(--bad)" }}>
          {err}
          {errExpired ? (
            <Link to="/login" className="btn btn-sm" style={{ marginLeft: 10 }}>去登录</Link>
          ) : (
            <button type="button" className="btn btn-sm" style={{ marginLeft: 10 }} onClick={() => load()}>重试</button>
          )}
        </div>
      )}

      {canLoad && data && (
        <div style={{ marginTop: 24 }}>
          {data.counts && (
            <div
              className="notice notice-accent"
              role="status"
              style={{ margin: "0 0 12px", display: "flex", gap: 8, flexWrap: "wrap" }}
            >
              <strong>可练 {data.counts.practice}</strong>
              <span>/</span>
              <strong>待修 {data.counts.needs_attention}</strong>
              <span className="dim">· 未删除全库 {data.counts.total} 道</span>
              <span className="dim xs">
                待修 = 未通过渲染、尚未审核或缺知识点；两项之和等于全库总数
              </span>
            </div>
          )}
          <div className="dim sm">待处理 {data.items.length} 道</div>

          {data.items.length === 0 && <div className="empty">队列是空的。导入题需在这里通过审核后才会对学生可见。</div>}

          {q && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "16px 0", flexWrap: "wrap" }}>
                <span className="xs num dim">{q.id}</span>
                <span className="tag">{q.proof_state}</span>
                <DifficultyBar level={q.level} />
                {q.kp_main && <span className="tag">{q.kp_main}</span>}
                <span className="dim xs" style={{ marginLeft: "auto" }}>
                  {idx + 1} / {data.items.length}
                </span>
              </div>

              <div style={{
                display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)",
                gap: 24, alignItems: "start",
              }}>
                <div style={{ minWidth: 0 }}>
                  <div className="side-title">原文</div>
                  <pre style={{
                    whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13, lineHeight: 1.7,
                    maxHeight: 420, overflowY: "auto", overflowX: "auto",
                    background: "var(--paper-2)", padding: 16, borderRadius: "var(--r)", margin: 0,
                    fontFamily: "Consolas, monospace", color: "var(--ink-2)",
                  }}>{q.stem}</pre>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="side-title">渲染</div>
                  <div style={{
                    fontSize: 15, lineHeight: 1.95, padding: 16, minWidth: 0,
                    overflowX: "auto", border: "1px solid var(--line)", borderRadius: "var(--r)",
                  }}>
                    <ReviewFormulaText text={q.stem} />
                    <div className="rule" style={{ margin: "12px 0" }} />
                    <div className="label">答案</div>
                    <div className="serif"><ReviewFormulaText text={q.answer} /></div>
                    <div className="label" style={{ marginTop: 8 }}>解析</div>
                    {splitSolutionSentences(q.solution).map((s, i) => (
                      <div key={i} style={{
                        display: "flex", gap: 8, alignItems: "flex-start",
                        marginTop: i === 0 ? 0 : 8, minWidth: 0,
                      }}>
                        <span className="xs num dim" style={{ flex: "0 0 auto", paddingTop: 2 }}>
                          {stepLabel(i)}
                        </span>
                        <div className="sm muted" style={{ flex: 1, minWidth: 0 }}>
                          <ReviewFormulaText text={s} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {(() => {
                const flags = q.scan_flags || {};
                if (!flags.scan) return null;
                const blocked = !!flags.formula_risk && !flags.formula_checked;
                return (
                  <div
                    style={{
                      marginTop: 16, padding: "10px 12px", borderRadius: "var(--r-sm, 6px)",
                      border: "1px solid var(--line)",
                      borderLeft: `3px solid ${blocked ? "var(--bad)" : "var(--ok, #2f7d52)"}`,
                      background: "var(--paper)",
                    }}
                  >
                    <div className="sm" style={{ color: blocked ? "var(--bad)" : "var(--ink-2)" }}>
                      {blocked
                        ? "扫描件转录的题：公式可能塌成一行（分数线、上下标会丢），请核对题干和解析后再放行。"
                        : "扫描件转录的题，公式已核对。"}
                      {(flags.formula_marks || []).length > 0 && (
                        <span className="dim xs"> 命中记号：{(flags.formula_marks || []).join(" ")}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ marginTop: 8 }}
                      onClick={async () => {
                        try {
                          await api.adminFormulaChecked(
                            q.id, !flags.formula_checked, token.trim(),
                          );
                          toast(flags.formula_checked ? "已撤销核对标记" : "已标记公式核对完成");
                          await load();
                        } catch (e) { toast(e.message || "标记失败"); }
                      }}
                    >
                      {flags.formula_checked ? "撤销「公式已核对」" : "公式已核对"}
                    </button>
                  </div>
                );
              })()}

              {mixedFormulaIssue && (
                <div
                  role="alert"
                  style={{
                    marginTop: 16,
                    padding: "10px 12px",
                    border: "1px solid var(--line)",
                    borderLeft: "3px solid var(--bad)",
                    borderRadius: "var(--r-sm, 6px)",
                    background: "var(--paper)",
                    color: "var(--bad)",
                  }}
                >
                  {mixedFormulaIssue} 修正后才能通过。
                </div>
              )}

              <div className="review-action-row">
                <div className="review-action-main">
                  <button
                    type="button" className="btn btn-primary" onClick={() => act("pass")}
                    disabled={Boolean(
                      mixedFormulaIssue
                      || (q.scan_flags?.scan
                        && q.scan_flags?.formula_risk
                        && !q.scan_flags?.formula_checked),
                    )}
                  >通过</button>
                  <button
                    type="button"
                    className="btn btn-quiet review-secondary-action"
                    aria-expanded={fixOpen}
                    aria-controls="review-fix-note"
                    onClick={() => setFixOpen((open) => !open)}
                  >
                    改一改
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet review-reject-action"
                    onClick={() => act("reject")}
                  >
                    退回
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet review-secondary-action"
                    aria-expanded={manualOpen}
                    onClick={openManualEditor}
                  >
                    {manualOpen ? "收起可视化编辑" : "可视化编辑"}
                  </button>
                </div>
                <div className="review-action-nav" aria-label="题目导航">
                  <button
                    type="button"
                    className="btn btn-quiet review-nav-action"
                    disabled={idx === 0}
                    onClick={() => setIdx((current) => Math.max(0, current - 1))}
                  >
                    上一道
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet review-nav-action"
                    disabled={idx + 1 >= data.items.length}
                    onClick={() => setIdx((current) => (
                      Math.min(data.items.length - 1, current + 1)
                    ))}
                  >
                    下一道
                  </button>
                </div>
              </div>

              {fixOpen && (
                <form
                  id="review-fix-note"
                  aria-label="改一改审核备注"
                  style={{
                    marginTop: 14,
                    padding: 14,
                    border: "1px solid var(--line)",
                    borderRadius: "var(--r)",
                    background: "var(--paper-2)",
                  }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (note.trim()) act("fix");
                  }}
                >
                  <div className="side-title" style={{ marginBottom: 10 }}>说明这道题要怎么改</div>
                  <div className="field">
                    <label htmlFor="review-note">审核备注（必填）</label>
                    <textarea
                      id="review-note"
                      className="textarea"
                      value={note}
                      autoFocus
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="例如：知识点应改为定积分换元"
                    />
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={!note.trim()}
                    >
                      提交「改一改」
                    </button>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      onClick={() => {
                        setFixOpen(false);
                        setNote("");
                      }}
                    >
                      取消
                    </button>
                  </div>
                </form>
              )}

              {manualOpen && (
                <section
                  aria-label="可视化编辑当前题"
                  style={{
                    marginTop: 14,
                    padding: 14,
                    border: "1px solid var(--line)",
                    borderRadius: "var(--r)",
                    background: "var(--paper-2)",
                  }}
                >
                  <div className="side-title" style={{ marginBottom: 10 }}>可视化编辑</div>
                  <div className="field">
                    <label htmlFor="review-manual-stem">题干</label>
                    <textarea
                      id="review-manual-stem"
                      className="textarea"
                      value={manualDraft.stem}
                      onChange={(event) => {
                        setManualDraft((draft) => ({ ...draft, stem: event.target.value }));
                        setManualError("");
                      }}
                      style={{ minHeight: 140 }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="review-manual-answer">答案</label>
                    <textarea
                      id="review-manual-answer"
                      className="textarea"
                      value={manualDraft.answer}
                      onChange={(event) => {
                        setManualDraft((draft) => ({ ...draft, answer: event.target.value }));
                        setManualError("");
                      }}
                      style={{ minHeight: 76 }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="review-manual-solution">解析（每个步骤写一行）</label>
                    <textarea
                      id="review-manual-solution"
                      className="textarea"
                      value={manualDraft.solution}
                      onChange={(event) => {
                        setManualDraft((draft) => ({ ...draft, solution: event.target.value }));
                        setManualError("");
                      }}
                      style={{ minHeight: 120 }}
                    />
                  </div>
                  <div
                    className="review-manual-fields"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "minmax(0, 1fr) minmax(140px, 160px)",
                      gap: 12,
                    }}
                  >
                    <div className="field">
                      <label>知识点</label>
                      <KpCombobox
                        value={manualDraft.kp_main}
                        options={kpOptions}
                        disabled={kpLoading || Boolean(kpLoadError)}
                        onChange={(value) => {
                          setManualDraft((draft) => ({ ...draft, kp_main: value }));
                          setManualError("");
                        }}
                      />
                      <small className="dim xs">
                        {kpLoading
                          ? "正在加载可选知识点…"
                          : kpLoadError
                            ? `知识点加载失败：${kpLoadError}`
                            : `共 ${kpOptions.length} 个可选知识点`}
                        {!kpLoading && kpLoadError && (
                          <button
                            type="button"
                            className="btn btn-sm btn-quiet"
                            style={{ marginLeft: 8 }}
                            onClick={() => setKpReload((value) => value + 1)}
                          >
                            重试
                          </button>
                        )}
                      </small>
                    </div>
                    <div className="field">
                      <label htmlFor="review-manual-level">难度</label>
                      <select
                        id="review-manual-level"
                        className="select"
                        value={manualDraft.level}
                        onChange={(event) => {
                          setManualDraft((draft) => ({
                            ...draft,
                            level: Number(event.target.value),
                          }));
                          setManualError("");
                        }}
                      >
                        {[0, 1, 2, 3, 4, 5].map((level) => (
                          <option key={level} value={level}>L{level}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {manualError && (
                    <div role="alert" className="sm" style={{ color: "var(--bad)", marginBottom: 10 }}>
                      {manualError}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={manualSaving}
                      onClick={saveManualQuestion}
                    >
                      {manualSaving ? "正在保存…" : "保存题目"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      disabled={manualSaving}
                      onClick={() => {
                        setManualDraft(reviewQuestionDraft(q));
                        setManualError("");
                      }}
                    >
                      放弃修改
                    </button>
                  </div>
                  <div className="dim xs" style={{ marginTop: 8 }}>
                    保存后学生端立即读取新内容；审核状态仍按现有流程处理。
                  </div>
                </section>
              )}

              <div style={{ marginTop: 16 }}>
                {!hasAiKey && (
                  <div
                    className="notice"
                    style={{
                      margin: "0 0 10px",
                      borderLeftColor: "var(--accent)",
                    }}
                  >
                    AI 功能尚未启用：缺少 API Key。请到
                    <Link to="/settings" style={{ color: "var(--accent)", margin: "0 4px" }}>
                      设置 → AI 用的 Key
                    </Link>
                    填写并保存；现在也可以直接使用上方「可视化编辑」改题干、答案、解析、知识点和难度。
                  </div>
                )}
                <div className="review-tool-row">
                  <div className="dropdown" ref={aiMenuRef}>
                    <button
                      type="button"
                      className={`btn btn-sm btn-quiet dropdown-trigger${aiOpen ? " is-open" : ""}`}
                      aria-haspopup="menu"
                      aria-expanded={aiOpen}
                      disabled={!!toolBusy || tagBusy || !!batchBusy}
                      onClick={() => setAiOpen((open) => !open)}
                    >
                      {batchBusy?.kind === "bulk-format"
                        ? `格式预览中 ${batchBusy.done}/${batchBusy.total}`
                        : tagBusy ? "AI 正在看…" : "AI 工具 ▾"}
                    </button>
                    {aiOpen && (
                      <div
                        className="dropdown-menu"
                        role="menu"
                        style={{
                          left: 0, right: "auto", zIndex: 900,
                          minWidth: 300, maxWidth: "min(360px, calc(100vw - 40px))",
                          maxHeight: "60vh", overflowY: "auto",
                        }}
                      >
                        {[
                          {
                            key: "tag",
                            label: "AI 标知识点+难度（当前题）",
                            action: tagCurrent,
                            requiresAi: true,
                          },
                          {
                            key: "format",
                            label: "AI 自动修格式（当前题）",
                            action: formatCurrent,
                          },
                          {
                            key: "solution",
                            label: "AI 生成解析（当前题）",
                            action: generateSolutionCurrent,
                            requiresAi: true,
                          },
                          {
                            key: "json",
                            label: "AI 修 JSON（当前题）",
                            action: fixJsonCurrent,
                            requiresAi: true,
                          },
                        ].map((item) => {
                          const disabled = Boolean(item.requiresAi && !hasAiKey);
                          return (
                          <button
                            key={item.key}
                            type="button"
                            role="menuitem"
                            className="dropdown-item"
                            style={{ display: "grid", gap: 2, whiteSpace: "normal" }}
                            disabled={disabled}
                            title={disabled ? "先到「设置 → AI 用的 Key」填写 API Key" : undefined}
                            onClick={() => {
                              setAiOpen(false);
                              item.action();
                            }}
                          >
                            <span>{item.label}</span>
                            <small className="dim" style={{ fontSize: 11, lineHeight: 1.45 }}>
                              {disabled
                                ? "先在「设置 → AI 用的 Key」填写 API Key；也可以手动编辑"
                                : "不会自动写库，结果先预览，点采用才保存"}
                            </small>
                          </button>
                          );
                        })}
                        <div
                          className="review-tool-section-label"
                          role="presentation"
                        >
                          批量处理（已选 {sel.length} 道）
                        </div>
                        <button
                          type="button"
                          role="menuitem"
                          className="dropdown-item"
                          style={{ display: "grid", gap: 2, whiteSpace: "normal" }}
                          disabled={!hasAiKey || tagBusy || !!batchBusy}
                          title={!hasAiKey ? "先到「设置 → AI 用的 Key」填写 API Key" : undefined}
                          onClick={() => {
                            setAiOpen(false);
                            doTag();
                          }}
                        >
                          <span>{tagBusy ? "AI 正在看…" : "批量标知识点 + 难度（AI 建议）"}</span>
                          <small className="dim" style={{ fontSize: 11, lineHeight: 1.45 }}>
                            {hasAiKey
                              ? "只给建议，不写库；未选时默认处理队列前 50 道"
                              : "未配置 API Key；请先到「设置 → AI 用的 Key」填写"}
                          </small>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="dropdown-item"
                          style={{ display: "grid", gap: 2, whiteSpace: "normal" }}
                          disabled={sel.length === 0 || tagBusy || !!batchBusy}
                          onClick={() => {
                            setAiOpen(false);
                            doBulkFormat();
                          }}
                        >
                          <span>
                            {batchBusy?.kind === "bulk-format"
                              ? `格式化中 ${batchBusy.done}/${batchBusy.total}`
                              : "批量修格式（AI，逐题）"}
                          </span>
                          {sel.length === 0 && (
                            <small style={{ color: "var(--bad)", fontSize: 11, lineHeight: 1.45 }}>
                              先勾选要处理的题
                            </small>
                          )}
                          <small className="dim" style={{ fontSize: 11, lineHeight: 1.45 }}>
                            只给建议，不写库
                          </small>
                        </button>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    aria-expanded={jsonOpen}
                    onClick={() => setJsonOpen((open) => !open)}
                  >
                    编辑 JSON {jsonOpen ? "▴" : "▾"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    disabled={rejected.length === 0 || !!batchBusy || !!delimiterBusy}
                    onClick={previewFormulaDelimiterRepair}
                  >
                    {delimiterBusy === "preview"
                      ? "正在预检…"
                      : `批量修正公式定界符（${rejectedSel.length || rejected.length}）`}
                  </button>
                </div>

                {delimiterPreview && (
                  <section
                    aria-label="公式定界符修复预览"
                    style={{
                      marginTop: 12,
                      padding: 12,
                      border: "1px solid var(--line)",
                      borderRadius: "var(--r)",
                      background: "var(--paper-2)",
                    }}
                  >
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <div className="side-title" style={{ flex: "1 1 260px" }}>
                        {delimiterPreview.applied ? "已写入结果" : "写入前逐条预览"}
                        {" · "}
                        预检 {delimiterPreview.selected_count} 道
                      </div>
                      <span className="tag">改文 {delimiterPreview.content_changed_count}</span>
                      <span className="tag">可转 rendered {delimiterPreview.promotable_count}</span>
                      <span className="tag">仍 rejected {delimiterPreview.still_rejected_count}</span>
                    </div>
                    <div
                      style={{
                        maxHeight: "52vh",
                        overflowY: "auto",
                        marginTop: 10,
                        borderTop: "1px solid var(--line)",
                      }}
                    >
                      {(delimiterPreview.items || []).map((item) => (
                        <div
                          key={item.id}
                          style={{
                            padding: "9px 2px",
                            borderBottom: "1px solid var(--line)",
                          }}
                        >
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                            <span className="xs num dim">{item.id}</span>
                            <span className="tag">
                              {item.proof_state_before} → {item.proof_state_after}
                            </span>
                            <span
                              className="xs"
                              style={{ color: item.renderable ? "var(--ink-3)" : "var(--bad)" }}
                            >
                              {item.content_changed ? "改定界符" : "文本无需改，仅重算状态"}
                            </span>
                          </div>
                          {(item.changes || []).map((change, index) => (
                            <div key={`${change.field}-${index}`} style={{ marginTop: 6 }}>
                              <div className="xs dim">{change.label}</div>
                              <div className="xs" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                                <code>{change.before}</code>
                                <span className="dim"> → </span>
                                <code>{change.after}</code>
                              </div>
                            </div>
                          ))}
                          {item.reason && (
                            <div role="alert" className="xs" style={{ marginTop: 5, color: "var(--bad)" }}>
                              {item.reason}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                      {!delimiterPreview.applied && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={!!delimiterBusy}
                          onClick={applyFormulaDelimiterRepair}
                        >
                          {delimiterBusy === "repair" ? "正在写入…" : "确认写入库"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-quiet"
                        disabled={!!delimiterBusy}
                        onClick={() => setDelimiterPreview(null)}
                      >
                        关闭预览
                      </button>
                    </div>
                  </section>
                )}

                {jsonOpen && (
                  <div style={{
                    marginTop: 8, padding: 12, border: "1px solid var(--line)",
                    borderRadius: "var(--r)", background: "var(--paper-2)",
                  }}>
                    <textarea
                      className="textarea"
                      aria-label="当前题 JSON"
                      value={jsonText}
                      spellCheck={false}
                      onChange={(event) => {
                        setJsonText(event.target.value);
                        setJsonError("");
                        setJsonChanges([]);
                      }}
                      style={{
                        width: "100%", minHeight: 280, resize: "vertical",
                        fontFamily: "Consolas, monospace", fontSize: 12, lineHeight: 1.55,
                      }}
                    />
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                      <button type="button" className="btn btn-sm" onClick={previewJsonCurrent}>
                        预览改动
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!!toolBusy || jsonSaving}
                        onClick={fixJsonCurrent}
                      >
                        {toolBusy === "json" ? "AI 正在修 JSON…" : "AI 修这份 JSON"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={!!toolBusy || jsonSaving}
                        onClick={saveJsonCurrent}
                      >
                        {jsonSaving ? "正在写入…" : "确认写入"}
                      </button>
                    </div>
                    <div className="dim xs" style={{ marginTop: 6 }}>
                      可改 stem、answer、solution、level、kp_main、kp_rel；id 只用于定位，不能修改。
                    </div>
                    {jsonError && (
                      <div role="alert" className="sm" style={{ marginTop: 8, color: "var(--bad)" }}>
                        {jsonError}
                      </div>
                    )}
                    {jsonChanges.length > 0 && (
                      <div style={{ marginTop: 10 }}>
                        <div className="label">字段改动预览（未写入）</div>
                        {jsonChanges.map((change) => (
                          <div
                            key={change.field}
                            className="sm"
                            style={{
                              display: "grid", gridTemplateColumns: "90px minmax(0,1fr)",
                              gap: 8, padding: "5px 0", borderBottom: "1px solid var(--line)",
                            }}
                          >
                            <code>{change.field}：</code>
                            <span style={{ minWidth: 0, wordBreak: "break-word" }}>
                              {changeValue(change.before)} → {changeValue(change.after)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {formatPreview && (
                  <div style={{
                    marginTop: 10, padding: 12, border: "1px solid var(--line)",
                    borderRadius: "var(--r)", overflowX: "auto", background: "var(--paper-2)",
                  }}>
                    <div className="label">格式预览（未保存）</div>
                    {(formatPreview.changes || []).length > 0 && (
                      <div className="xs dim" style={{ marginTop: 4 }}>
                        共 {(formatPreview.changes || []).length} 处格式变化
                      </div>
                    )}
                    {Object.keys(formatPreview.errors || {}).length > 0 && (
                      <div className="xs" style={{ marginTop: 4, color: "var(--bad)" }}>
                        仍有公式提示：{Object.values(formatPreview.errors).filter(Boolean).join("；")}
                      </div>
                    )}
                    <div style={{ marginTop: 8 }}><ReviewFormulaText text={formatPreview.stem || ""} /></div>
                    <div className="label" style={{ marginTop: 8 }}>答案</div>
                    <ReviewFormulaText text={formatPreview.answer || ""} />
                    <div className="label" style={{ marginTop: 8 }}>解析</div>
                    {(formatPreview.solution || []).map((step, i) => (
                      <div key={i} style={{ display: "flex", gap: 8, marginTop: i === 0 ? 0 : 8 }}>
                        <span className="xs num dim">{stepLabel(i)}</span>
                        <div style={{ flex: 1, minWidth: 0 }}><ReviewFormulaText text={step} /></div>
                      </div>
                    ))}
                    {(formatPreview.batchResults || []).length > 1 && (
                      <div style={{ marginTop: 10 }}>
                        <div className="label">其余题目预览结果（均未保存）</div>
                        {formatPreview.batchResults.slice(1).map((item) => (
                          <div
                            key={item.id}
                            className="sm"
                            style={{
                              display: "flex", gap: 8, alignItems: "center",
                              padding: "5px 0", borderBottom: "1px solid var(--line)",
                            }}
                          >
                            <span className="xs num dim">{item.id}</span>
                            <span>{(item.changes || []).length} 处改动</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ marginTop: 10 }}
                      disabled={!!toolBusy}
                      onClick={adoptFormatPreview}
                    >
                      {toolBusy === "adopt-format" ? "正在采用…" : "采用格式预览"}
                    </button>
                  </div>
                )}

                {solutionPreview && (
                  <div style={{
                    marginTop: 10, padding: 12, border: "1px solid var(--line)",
                    borderRadius: "var(--r)", overflowX: "auto", background: "var(--paper-2)",
                  }}>
                    <div className="label">解析预览（未保存）</div>
                    {solutionAnswerPreview && (
                      <div style={{ marginTop: 8 }}>
                        <span className="xs dim">答案（采用时自动填入）　</span>
                        <ReviewFormulaText text={solutionAnswerPreview} />
                      </div>
                    )}
                    {solutionPreview.map((step, i) => (
                      <div key={i} style={{ display: "flex", gap: 8, marginTop: i === 0 ? 8 : 8 }}>
                        <span className="xs num dim">{stepLabel(i)}</span>
                        <div style={{ flex: 1, minWidth: 0 }}><ReviewFormulaText text={step} /></div>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ marginTop: 10 }}
                      disabled={!!toolBusy}
                      onClick={adoptSolutionPreview}
                    >
                      {toolBusy === "adopt-solution" ? "正在采用…" : "采用解析预览"}
                    </button>
                  </div>
                )}
              </div>

            </>
          )}

          {data.items.length > 0 && (
            <>
              <div className="rule" style={{ margin: "32px 0 16px" }} />
              <div className="side-title">批量处理（改了 {sel.length} 道）</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
                <button type="button" className="btn btn-sm btn-quiet"
                  disabled={!!batchBusy}
                  onClick={() => setSel(sel.length === data.items.length ? [] : data.items.map((x) => x.id))}>
                  {sel.length === data.items.length ? "取消全选" : "全选队列"}
                </button>
                <div className="dropdown" ref={bulkOpsMenuRef}>
                  <button
                    type="button"
                    className={`btn btn-sm dropdown-trigger${bulkOpsOpen ? " is-open" : ""}`}
                    aria-haspopup="menu"
                    aria-expanded={bulkOpsOpen}
                    onClick={() => setBulkOpsOpen((open) => !open)}
                  >
                    {batchBusy?.kind === "approve"
                      ? `通过中 ${batchBusy.done}/${batchBusy.total}`
                      : batchBusy?.kind === "reject"
                        ? `退回中 ${batchBusy.done}/${batchBusy.total}`
                        : batchBusy?.kind === "soft-delete"
                          ? `删除中 ${batchBusy.done}/${batchBusy.total}`
                          : "批量操作 ▾"}
                  </button>
                  {bulkOpsOpen && (
                    <div
                      className="dropdown-menu"
                      role="menu"
                      style={{
                        left: 0, right: "auto", zIndex: 900,
                        minWidth: 240, maxWidth: "min(360px, calc(100vw - 40px))",
                        maxHeight: "60vh", overflowY: "auto",
                      }}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="dropdown-item"
                        disabled={sel.length === 0 || !!batchBusy}
                        onClick={() => {
                          setBulkOpsOpen(false);
                          doBulkApprove();
                        }}
                      >
                        {batchBusy?.kind === "approve"
                          ? `通过中 ${batchBusy.done}/${batchBusy.total}`
                          : `批量通过（${sel.length} 道）`}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="dropdown-item"
                        disabled={sel.length === 0 || !!batchBusy}
                        onClick={() => {
                          setBulkOpsOpen(false);
                          doBulkReject();
                        }}
                      >
                        {batchBusy?.kind === "reject"
                          ? `退回中 ${batchBusy.done}/${batchBusy.total}`
                          : `批量退回（${sel.length} 道）`}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="dropdown-item is-danger"
                        disabled={sel.length === 0 || !!batchBusy}
                        onClick={() => {
                          setBulkOpsOpen(false);
                          doBulkSoftDelete();
                        }}
                      >
                        {batchBusy?.kind === "soft-delete"
                          ? `删除中 ${batchBusy.done}/${batchBusy.total}`
                          : `批量删除（${sel.length} 道）`}
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {batchNotice?.scope === "queue" && (
                <div role="status" className="xs" style={{ marginTop: 8, color: "var(--bad)" }}>
                  {batchNotice.text}
                </div>
              )}

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                <span
                  style={{ display: "inline-flex" }}
                  onClick={() => { if (sel.length === 0) toast("先勾选要导出的题目"); }}
                >
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={exportSelected}
                    disabled={sel.length === 0}
                    style={sel.length === 0 ? { pointerEvents: "none" } : undefined}
                  >
                    导出所选 JSON
                  </button>
                </span>
                <Link className="btn btn-sm btn-quiet" to="/admin/import">导入题目</Link>
              </div>

              <div style={{ marginTop: 10 }}>
                {(showAllItems ? data.items : data.items.slice(0, 5)).map((it) => (
                  <label key={it.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "5px 0", fontSize: 13, color: "var(--ink-2)" }}>
                    <input type="checkbox" checked={sel.includes(it.id)} disabled={!!batchBusy}
                      onChange={() => toggle(it.id)} />
                    <span className="xs num dim">{it.id}</span>
                    <span className="xs">{it.kp_main || "（无知识点）"}</span>
                    <DifficultyBar level={it.level} />
                  </label>
                ))}
                {data.items.length > 5 && (
                  <button type="button" className="btn btn-sm btn-quiet" style={{ marginTop: 8 }}
                    onClick={() => setShowAllItems((v) => !v)}>
                    {showAllItems ? "收起（只列前 5 道）" : `展开全部 ${data.items.length} 道`}
                  </button>
                )}
              </div>

              {sugg.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div className="side-title" style={{ flex: 1 }}>AI 建议（两轮一致且把握度 ≥ 0.80 才能批量采用）</div>
                    <button type="button" className="btn btn-sm"
                      disabled={!sugg.some(eligible)}
                      onClick={() => adopt(sugg.filter(eligible))}>
                      批量采用合格建议
                    </button>
                  </div>
                  {sugg.map((it, i) => (
                    <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                      <span className="num dim xs">{it.id}</span>
                      <span>{it.kp_suggest || "（无）"}</span>
                      <span className="num xs dim">L{it.level_suggest ?? "—"}</span>
                      {!it.agree && <span className="xs dim">两轮不一致</span>}
                      {it.invalid && <span className="xs dim">建议无效</span>}
                      <span className="num xs dim">把握 {it.confidence === null ? "—" : it.confidence}</span>
                      <span className="xs dim" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.reason}</span>
                      {eligible(it)
                        ? <button type="button" className="btn btn-sm" style={{ marginLeft: "auto" }} onClick={() => adopt([it])}>采用</button>
                        : <span className="dim xs" style={{ marginLeft: "auto" }}>需人工复核</span>}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          <div className="rule" style={{ margin: "32px 0 16px" }} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div className="side-title" style={{ flex: "1 1 220px" }}>已退回（{rejected.length}）</div>
            {rejected.length > 0 && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  disabled={!!batchBusy}
                  onClick={() => setRejectedSel(
                    rejectedSel.length === rejected.length ? [] : rejected.map((item) => item.id),
                  )}
                >
                  {rejectedSel.length === rejected.length ? "取消全选" : "全选"}
                </button>
                <div className="dropdown" ref={rejectedOpsMenuRef}>
                  <button
                    type="button"
                    className={`btn btn-sm dropdown-trigger${rejectedOpsOpen ? " is-open" : ""}`}
                    aria-haspopup="menu"
                    aria-expanded={rejectedOpsOpen}
                    onClick={() => setRejectedOpsOpen((open) => !open)}
                  >
                    {batchBusy?.kind === "restore"
                      ? `恢复中 ${batchBusy.done}/${batchBusy.total}`
                      : batchBusy?.kind === "hard-delete"
                        ? `彻底删除中 ${batchBusy.done}/${batchBusy.total}`
                        : "批量操作 ▾"}
                  </button>
                  {rejectedOpsOpen && (
                    <div
                      className="dropdown-menu"
                      role="menu"
                      style={{
                        left: 0, right: "auto", zIndex: 900,
                        minWidth: 240, maxWidth: "min(360px, calc(100vw - 40px))",
                        maxHeight: "60vh", overflowY: "auto",
                      }}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="dropdown-item"
                        disabled={rejectedSel.length === 0 || !!batchBusy}
                        onClick={() => {
                          setRejectedOpsOpen(false);
                          doBulkRestore();
                        }}
                      >
                        {batchBusy?.kind === "restore"
                          ? `恢复中 ${batchBusy.done}/${batchBusy.total}`
                          : `批量恢复（${rejectedSel.length} 道）`}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="dropdown-item is-danger"
                        disabled={rejectedSel.length === 0 || !!batchBusy}
                        onClick={() => {
                          setRejectedOpsOpen(false);
                          doBulkHardDelete();
                        }}
                      >
                        {batchBusy?.kind === "hard-delete"
                          ? `彻底删除中 ${batchBusy.done}/${batchBusy.total}`
                          : `批量彻底删除（${rejectedSel.length} 道）`}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          {batchNotice?.scope === "rejected" && (
            <div role="status" className="xs" style={{ marginTop: 8, color: "var(--bad)" }}>
              {batchNotice.text}
            </div>
          )}
          {rejected.length === 0 && (
            <div className="dim sm" style={{ padding: "8px 0" }}>暂无已退回题目。</div>
          )}
          {rejected.map((q) => (
            <div key={q.id} style={{
              display: "flex", gap: 10, alignItems: "center", padding: "8px 0",
              borderBottom: "1px solid var(--line)", flexWrap: "wrap",
            }}>
              <input
                type="checkbox"
                aria-label={`选择题目 ${q.id}`}
                checked={rejectedSel.includes(q.id)}
                disabled={!!batchBusy}
                onChange={() => toggleRejected(q.id)}
              />
              <span className="xs num dim">{q.id}</span>
              <span className="xs" style={{
                flex: "1 1 220px", minWidth: 0, overflow: "hidden", whiteSpace: "nowrap",
              }}><ReviewFormulaText text={q.stem} /></span>
              <span className="xs dim">{q.updated_at}</span>
              <button type="button" className="btn btn-sm" disabled={!!batchBusy}
                onClick={() => restoreRejected(q.id)}>
                恢复待审
              </button>
              <button type="button" className="btn btn-sm btn-bad" disabled={!!batchBusy}
                onClick={() => removeQuestion(q.id)}>
                彻底删除
              </button>
            </div>
          ))}

          <div className="rule" style={{ margin: "32px 0 16px" }} />
          <div className="side-title">已删除（{deleted.length}）</div>
          {deleted.length === 0 && (
            <div className="dim sm" style={{ padding: "8px 0" }}>暂无已删除题目。</div>
          )}
          {deleted.map((q) => (
            <div key={q.id} style={{
              display: "flex", gap: 10, alignItems: "center", padding: "8px 0",
              borderBottom: "1px solid var(--line)", flexWrap: "wrap",
            }}>
              <span className="xs num dim">{q.id}</span>
              <span className="xs" style={{
                flex: "1 1 220px", minWidth: 0, overflow: "hidden", whiteSpace: "nowrap",
              }}><ReviewFormulaText text={q.stem} /></span>
              <span className="xs dim">{q.deleted_at}</span>
              <button type="button" className="btn btn-sm" onClick={() => restoreDeleted(q.id)}>
                恢复
              </button>
              <button type="button" className="btn btn-sm btn-bad" onClick={() => removeQuestion(q.id)}>
                彻底删除
              </button>
            </div>
          ))}

          {data.reports.length > 0 && (
            <>
              <div className="rule" style={{ margin: "32px 0 16px" }} />
              <div className="side-title">学生反馈：知识点好像不对</div>
              {data.reports.map((r) => (
                <div key={r.id} style={{ display: "flex", gap: 12, alignItems: "baseline", padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
                  <span className="xs num dim">{r.question_id}</span>
                  <span className="xs muted">{r.note || "（没写原因）"}</span>
                  <span className="xs dim" style={{ marginLeft: "auto" }}>{r.created_at}</span>
                  <button type="button" className="btn btn-sm btn-quiet"
                    onClick={async () => { await api.adminReports(r.id, token.trim()); load(); }}>已处理</button>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
