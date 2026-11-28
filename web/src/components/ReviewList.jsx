import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../lib/api";
import { getLlm } from "../lib/store";
import ExportDialog from "./ExportDialog";
import Modal from "./Modal";
import SolutionModal from "./SolutionModal";
import Formula from "./Formula";
import QuestionImages from "./QuestionImages";
import { renderAiText } from "../lib/aiText";
import { tokenizeInline } from "../lib/markdown";

const ERROR_LABELS = {
  concept: "概念错",
  calc: "计算错",
  careless: "看错",
  method: "方法错",
  none: "未标注",
};

const HEADERS = [
  "",
  "排名",
  "题号",
  "错人数",
  "做题人数",
  "错误率",
  "平均用时",
  "错因分布",
  "为什么讲它",
];

function percent(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `${(number * 100).toFixed(1)}%` : "—";
}

function seconds(value) {
  if (value === null || value === undefined || value === "") return "—";
  return `${value} 秒`;
}

function errorTypes(item) {
  const values = item?.error_types;
  if (!values || typeof values !== "object" || Array.isArray(values)) return "未标注";
  const entries = Object.entries(values).sort((a, b) => Number(b[1]) - Number(a[1]));
  if (!entries.length) return "未标注";
  return entries
    .map(([name, count]) => `${ERROR_LABELS[name] || name}（${count} 人）`)
    .join("、");
}

function updatedAt(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function archiveTime(value) {
  const text = String(value || "").trim().replace("T", " ");
  return text ? text.slice(0, 16) : "—";
}

function errorFromResponse(response) {
  return response.text().then((text) => {
    let detail = "";
    try {
      detail = JSON.parse(text)?.detail || "";
    } catch (error) {
      detail = "";
    }
    const result = new Error(detail || `请求失败（${response.status}）`);
    result.status = response.status;
    if (response.status === 401) {
      result.code = "auth_expired";
      window.dispatchEvent(new Event("gs-auth-expired"));
    }
    return result;
  });
}

function loadErrorMessage(error) {
  const message = String(error?.message || "").trim();
  if (message && /[\u4e00-\u9fff]/.test(message)) return message;
  return "讲评清单读取失败，请稍后重试";
}

async function removeReviewItems(classCode, qids, token) {
  const response = await fetch("/api/teacher/review/remove", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ class_code: classCode, qids }),
  });
  if (!response.ok) throw await errorFromResponse(response);
  return response.json();
}

function downloadName(header) {
  const encoded = String(header || "").match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch (error) {
      return encoded[1].trim();
    }
  }
  const plain = String(header || "").match(/filename="([^"]+)"/i);
  return plain?.[1] || "讲评清单.xlsx";
}

// AI 文本先经过统一管道，再用共享 tokenizer 渲染粗体和公式。
function renderAiTokens(tokens, prefix) {
  return tokens.map((token, index) => {
    const key = `${prefix}-${index}`;
    if (token.type === "formula") {
      return <Formula key={key} text={token.value} />;
    }
    if (token.type === "strong") {
      return <strong key={key}>{renderAiTokens(token.children, `${key}-strong`)}</strong>;
    }
    if (token.type === "em") {
      return <em key={key}>{renderAiTokens(token.children, `${key}-em`)}</em>;
    }
    if (token.type === "code") {
      return <code key={key} className="md-code">{token.value}</code>;
    }
    return <React.Fragment key={key}>{token.value}</React.Fragment>;
  });
}

function AiText({ text }) {
  const value = renderAiText(text);
  if (!value) return null;
  return (
    <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
      {renderAiTokens(tokenizeInline(value), "review-ai")}
    </span>
  );
}

function AnalysisList({ items, ordered = false }) {
  const values = (Array.isArray(items) ? items : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  if (!values.length) return <p className="review-ai-empty">—</p>;
  const List = ordered ? "ol" : "ul";
  return (
    <List className={ordered ? "review-ai-plan" : "review-ai-list"}>
      {values.map((item, index) => (
        <li key={`${item}-${index}`}><AiText text={item} /></li>
      ))}
    </List>
  );
}

function ReviewFollowup({ analysis, classCode, user, handleAuthError }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const nextMessageId = useRef(0);
  const busy = messages.some((message) => message.pending);

  const completedHistory = () => {
    const history = [];
    for (let index = 0; index < messages.length; index += 1) {
      const userMessage = messages[index];
      const assistantMessage = messages[index + 1];
      if (
        userMessage?.role === "user"
        && assistantMessage?.role === "assistant"
        && !assistantMessage.pending
        && !assistantMessage.error
        && assistantMessage.content
      ) {
        history.push({ role: "user", content: userMessage.content });
        history.push({ role: "assistant", content: assistantMessage.content });
        index += 1;
      }
    }
    return history;
  };

  const requestAnswer = async (assistantId, question, history) => {
    setMessages((current) => current.map((message) => (
      message.id === assistantId
        ? { ...message, pending: true, error: "" }
        : message
    )));
    try {
      const llm = getLlm();
      const result = await api.aiReviewFollowup(
        classCode,
        question,
        history,
        analysis,
        String(llm?.key || "").trim(),
        String(llm?.base || "").trim(),
        String(llm?.model || "").trim(),
        user?.token,
      );
      setMessages((current) => current.map((message) => (
        message.id === assistantId
          ? {
            ...message,
            pending: false,
            content: String(result?.answer || ""),
            source: result?.source || "ai",
            note: result?.note || "",
            error: "",
          }
          : message
      )));
    } catch (requestError) {
      const authHandled = Boolean(handleAuthError?.(requestError));
      setMessages((current) => current.map((message) => (
        message.id === assistantId
          ? {
            ...message,
            pending: false,
            content: "",
            error: authHandled
              ? "登录已失效，请重新登录后再问"
              : (requestError?.message || "追问失败，请重试"),
          }
          : message
      )));
    }
  };

  const ask = () => {
    const question = input.trim();
    if (!question || busy) return;
    const history = completedHistory();
    const userMessage = {
      id: `user-${nextMessageId.current += 1}`,
      role: "user",
      content: question,
    };
    const assistantMessage = {
      id: `assistant-${nextMessageId.current += 1}`,
      role: "assistant",
      content: "",
      pending: true,
      error: "",
      question,
      history,
    };
    setMessages((current) => [...current, userMessage, assistantMessage]);
    setInput("");
    requestAnswer(assistantMessage.id, question, history);
  };

  const retry = (message) => {
    if (busy || !message?.question) return;
    requestAnswer(message.id, message.question, message.history || []);
  };

  const visibleMessages = messages.slice(-12);
  return (
    <div className="review-followup">
      <div className="review-followup-head">
        <h3>继续追问</h3>
        <span className="xs dim">仅保留在当前页面</span>
      </div>
      <div className="review-followup-log" aria-live="polite">
        {visibleMessages.length === 0 ? (
          <p className="review-followup-empty">
            可以继续问讲法、前置知识或课堂组织方式。
          </p>
        ) : visibleMessages.map((message) => (
          <div
            key={message.id}
            className={`review-followup-message is-${message.role}`}
          >
            <div className="review-followup-label">
              {message.role === "user" ? "老师问" : "AI 答"}
            </div>
            {message.pending ? (
              <p className="review-followup-text is-pending">AI 正在回答…</p>
            ) : message.error ? (
              <div className="review-followup-error-row">
                <span>{message.error}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={() => retry(message)}
                  disabled={busy}
                >
                  重试
                </button>
              </div>
            ) : (
              <>
                <p className="review-followup-text"><AiText text={message.content} /></p>
                {message.source === "rule" && message.note && (
                  <p className="review-followup-note">{message.note}</p>
                )}
              </>
            )}
          </div>
        ))}
      </div>
      <div className="review-followup-compose">
        <textarea
          rows={2}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="比如：这题能不能换个讲法？这个知识点要不要先补前置？"
          disabled={busy}
          aria-label="继续追问 AI"
        />
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={ask}
          disabled={busy || !input.trim()}
        >
          问 AI
        </button>
      </div>
    </div>
  );
}

function ReviewAnalysisCard({
  result,
  busy,
  onReanalyze,
  onCollapse,
  onPreview,
  classCode,
  user,
  handleAuthError,
}) {
  if (!result) return null;
  const sourceNote = result.source === "ai"
    ? "由 AI 生成"
    : result.note || (result.source === "empty" ? "这批无需调用模型" : "由规则生成");
  return (
    <section className="review-ai-card" aria-label="AI 讲评分析">
      <div className="review-ai-card-head">
        <div>
          <span className="review-ai-kicker">AI 讲评分析</span>
          <p className="review-ai-summary"><AiText text={result.summary || "这批题暂无分析结论"} /></p>
        </div>
        <div className="review-ai-card-actions">
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={onReanalyze}
            disabled={busy}
          >
            {busy ? "分析中…" : "重新分析"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={onCollapse}
          >
            收起
          </button>
        </div>
      </div>

      {result.plan?.length > 0 && (
        <div className="review-ai-section">
          <h3>建议先讲</h3>
          <ol className="review-ai-plan">
            {result.plan.map((item) => (
              <li key={`${item.order}-${item.qid}`}>
                <button
                  type="button"
                  className="review-ai-qid"
                  onClick={() => onPreview(item.qid)}
                >
                  {item.qid}
                </button>
                <span> — <AiText text={item.why || "错误率较高，建议优先处理"} /></span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {result.weak_points?.length > 0 && (
        <div className="review-ai-section">
          <h3>共性弱点</h3>
          <ul className="review-ai-list">
            {result.weak_points.map((item, index) => (
              <li key={`${item.kp}-${index}`}>
                <strong>{item.kp}</strong>
                <span> — <AiText text={item.evidence || "集中出错"} /></span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.advice?.length > 0 && (
        <div className="review-ai-section">
          <h3>给老师的建议</h3>
          <ul className="review-ai-list">
            {result.advice.map((item, index) => (
              <li key={`${item}-${index}`}><AiText text={item} /></li>
            ))}
          </ul>
        </div>
      )}

      <ReviewFollowup
        analysis={result.summary || ""}
        classCode={classCode}
        user={user}
        handleAuthError={handleAuthError}
      />

      <p className={`review-ai-source${result.source === "rule" ? " is-rule" : ""}`}>
        {sourceNote}
      </p>
    </section>
  );
}

export default function ReviewList({
  classCode,
  user,
  toast,
  handleAuthError,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [previewQid, setPreviewQid] = useState(null);
  const [questionModal, setQuestionModal] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [analysisCollapsed, setAnalysisCollapsed] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [archivedItems, setArchivedItems] = useState([]);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [archivedError, setArchivedError] = useState("");
  const [archivedSelectedIds, setArchivedSelectedIds] = useState([]);
  const [restoringQid, setRestoringQid] = useState("");
  const [removingQids, setRemovingQids] = useState([]);
  const [removeConfirmQids, setRemoveConfirmQids] = useState([]);
  const requestSequence = useRef(0);
  const analysisSequence = useRef(0);
  const questionSequence = useRef(0);
  const authErrorHandler = useRef(handleAuthError);

  useEffect(() => {
    authErrorHandler.current = handleAuthError;
  }, [handleAuthError]);

  const loadReview = useCallback(async (force) => {
    if (!classCode || !user?.token) {
      setData(null);
      setError("");
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const sequence = requestSequence.current + 1;
    requestSequence.current = sequence;
    const forced = Boolean(force);
    if (forced) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/teacher/review?class_code=${encodeURIComponent(classCode)}&force=${forced ? 1 : 0}`,
        { headers: { Authorization: `Bearer ${user.token}` } },
      );
      if (!response.ok) throw await errorFromResponse(response);
      const result = await response.json();
      if (sequence !== requestSequence.current) return;
      setData(result);
      if (forced) {
        setAnalysis(null);
        setAnalysisCollapsed(false);
      }
      const qids = new Set((result?.review_list || []).map((item) => String(item.qid)));
      setSelectedIds((current) => current.filter((id) => qids.has(String(id))));
    } catch (requestError) {
      if (sequence !== requestSequence.current) return;
      if (!authErrorHandler.current?.(requestError)) {
        setError(loadErrorMessage(requestError));
      }
    } finally {
      if (sequence === requestSequence.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [classCode, user?.token]);

  useEffect(() => {
    setData(null);
    setSelectedIds([]);
    setPreviewQid(null);
    setQuestionModal(null);
    setExportOpen(false);
    setAnalysis(null);
    setAnalysisCollapsed(false);
    setAnalyzing(false);
    setAnalysisError("");
    setArchiveBusy(false);
    setArchivedOpen(false);
    setArchivedItems([]);
    setArchivedLoading(false);
    setArchivedError("");
    setArchivedSelectedIds([]);
    setRestoringQid("");
    setRemovingQids([]);
    setRemoveConfirmQids([]);
    setError("");
    loadReview(false);
    return () => {
      requestSequence.current += 1;
      analysisSequence.current += 1;
      questionSequence.current += 1;
    };
  }, [classCode, loadReview]);

  const items = data?.review_list || [];
  // 默认只露前 6 道，其余折叠（老师看板里题多时一屏放不下）
  const [listExpanded, setListExpanded] = useState(false);
  const FOLD_LIMIT = 6;
  const visibleItems = listExpanded ? items : items.slice(0, FOLD_LIMIT);
  const allSelected = items.length > 0 && selectedIds.length === items.length;
  const selectedQids = useMemo(() => (
    selectedIds.filter((id) => items.some((item) => String(item.qid) === String(id)))
  ), [items, selectedIds]);

  const toggleOne = (qid) => {
    setSelectedIds((current) => (
      current.includes(qid)
        ? current.filter((id) => id !== qid)
        : [...current, qid]
    ));
  };

  const toggleAll = () => {
    setSelectedIds(allSelected ? [] : items.map((item) => item.qid));
  };

  const archiveItems = async (qids) => {
    if (!classCode || !user?.token || archiveBusy || !qids.length) return;
    setArchiveBusy(true);
    try {
      const result = await api.teacherReviewArchive(classCode, qids, user.token);
      const archivedSet = new Set(qids.map((qid) => String(qid)));
      toast?.("已归档，可在「已归档」里恢复");
      setData((current) => {
        if (!current) return current;
        return {
          ...current,
          review_list: (current.review_list || []).filter(
            (item) => !archivedSet.has(String(item.qid)),
          ),
          archived_count: Number.isFinite(result?.archived_count)
            ? result.archived_count
            : Number(current.archived_count || 0) + Number(result?.archived || 0),
        };
      });
      setSelectedIds((current) => (
        current.filter((qid) => !archivedSet.has(String(qid)))
      ));
      setArchivedItems((current) => (
        current.filter((item) => !archivedSet.has(String(item.qid)))
      ));
      setAnalysis((current) => (
        current && Array.isArray(current.plan)
          ? {
            ...current,
            plan: current.plan.filter(
              (item) => !archivedSet.has(String(item.qid)),
            ),
          }
          : current
      ));
    } catch (requestError) {
      if (!handleAuthError?.(requestError)) {
        toast?.(requestError?.message || "归档失败，请稍后重试");
      }
    } finally {
      setArchiveBusy(false);
    }
  };

  const openArchived = async () => {
    if (!classCode || !user?.token || archivedLoading) return;
    setArchivedOpen(true);
    setArchivedSelectedIds([]);
    setArchivedLoading(true);
    setArchivedError("");
    try {
      const result = await api.teacherReviewArchived(classCode, user.token);
      setArchivedItems(Array.isArray(result?.items) ? result.items : []);
      setData((current) => (
        current
          ? {
            ...current,
            archived_count: Number.isFinite(result?.archived_count)
              ? result.archived_count
              : (result?.items || []).length,
          }
          : current
      ));
    } catch (requestError) {
      if (!handleAuthError?.(requestError)) {
        setArchivedError(requestError?.message || "已归档清单读取失败，请稍后重试");
      }
    } finally {
      setArchivedLoading(false);
    }
  };

  const archiveSelectionKey = (qid) => String(qid);
  const archivedAllSelected = (
    archivedItems.length > 0
    && archivedItems.every((item) => (
      archivedSelectedIds.includes(archiveSelectionKey(item.qid))
    ))
  );
  const archivedSelectedQids = archivedSelectedIds.filter((qid) => (
    archivedItems.some((item) => archiveSelectionKey(item.qid) === qid)
  ));
  const archivedMutationBusy = Boolean(restoringQid || removingQids.length);

  const toggleArchivedOne = (qid) => {
    const key = archiveSelectionKey(qid);
    setArchivedSelectedIds((current) => (
      current.includes(key)
        ? current.filter((id) => id !== key)
        : [...current, key]
    ));
  };

  const toggleAllArchived = () => {
    setArchivedSelectedIds(
      archivedAllSelected
        ? []
        : archivedItems.map((item) => archiveSelectionKey(item.qid)),
    );
  };

  const restoreArchived = async (qids) => {
    if (
      !classCode
      || !user?.token
      || archivedMutationBusy
      || !qids.length
    ) return;
    const sourceQids = qids.map(String);
    setRestoringQid(sourceQids.length === 1 ? sourceQids[0] : "__batch__");
    try {
      const result = await api.teacherReviewUnarchive(
        classCode,
        sourceQids,
        user.token,
      );
      const restoredSet = new Set(sourceQids);
      const restored = Number.isFinite(result?.restored)
        ? result.restored
        : sourceQids.length;
      setArchivedItems((current) => (
        current.filter((item) => !restoredSet.has(String(item.qid)))
      ));
      setArchivedSelectedIds((current) => (
        current.filter((qid) => !restoredSet.has(qid))
      ));
      setData((current) => (
        current
          ? {
            ...current,
            archived_count: Number.isFinite(result?.archived_count)
              ? result.archived_count
              : Math.max(0, Number(current.archived_count || 0) - restored),
          }
          : current
      ));
      toast?.(`已恢复 ${restored} 道，已回到表格`);
      // 读本机缓存把表格补回来（不 force，不打云端），免得老师以为没恢复成功
      await loadReview(false);
    } catch (requestError) {
      if (!handleAuthError?.(requestError)) {
        toast?.(requestError?.message || "恢复失败，请稍后重试");
      }
    } finally {
      setRestoringQid("");
    }
  };

  const requestRemoveArchived = (qids) => {
    if (archivedMutationBusy || !qids.length) return;
    setRemoveConfirmQids(qids.map(String));
  };

  const closeRemoveConfirm = () => {
    if (removingQids.length) return;
    setRemoveConfirmQids([]);
  };

  const removeArchived = async () => {
    if (
      !classCode
      || !user?.token
      || archivedMutationBusy
      || !removeConfirmQids.length
    ) return;
    const sourceQids = removeConfirmQids.map(String);
    setRemovingQids(sourceQids);
    try {
      const result = await removeReviewItems(classCode, sourceQids, user.token);
      const removedSet = new Set(sourceQids);
      const removed = Number.isFinite(result?.removed)
        ? result.removed
        : sourceQids.length;
      setArchivedItems((current) => (
        current.filter((item) => !removedSet.has(String(item.qid)))
      ));
      setArchivedSelectedIds((current) => (
        current.filter((qid) => !removedSet.has(qid))
      ));
      setData((current) => (
        current
          ? {
            ...current,
            archived_count: Math.max(
              0,
              Number(current.archived_count || 0) - removed,
            ),
          }
          : current
      ));
      setRemoveConfirmQids([]);
      toast?.(`已彻底删除 ${removed} 道，本题库和其它班不受影响`);
    } catch (requestError) {
      if (!handleAuthError?.(requestError)) {
        toast?.(requestError?.message || "彻底删除失败，请稍后重试");
      }
    } finally {
      setRemovingQids([]);
    }
  };

  const favoriteSelected = async () => {
    if (!selectedQids.length || favoriteBusy) return;
    setFavoriteBusy(true);
    try {
      await api.addFavoritesBatch(selectedQids, user.user_id);
      toast?.(`已收藏 ${selectedQids.length} 道`);
      setSelectedIds([]);
    } catch (requestError) {
      if (!handleAuthError?.(requestError)) {
        toast?.(requestError?.message || "收藏失败，请稍后重试");
      }
    } finally {
      setFavoriteBusy(false);
    }
  };

  const exportExcel = async () => {
    if (!classCode || !user?.token || exporting) return;
    setExporting(true);
    try {
      const response = await fetch(
        `/api/teacher/review.xlsx?class_code=${encodeURIComponent(classCode)}`,
        { headers: { Authorization: `Bearer ${user.token}` } },
      );
      if (!response.ok) throw await errorFromResponse(response);
      const blob = await response.blob();
      const filename = downloadName(response.headers.get("Content-Disposition"));
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      toast?.("Excel 已开始下载");
    } catch (requestError) {
      if (!handleAuthError?.(requestError)) {
        toast?.(requestError?.message || "导出 Excel 失败，请稍后重试");
      }
    } finally {
      setExporting(false);
    }
  };

  const analyzeReview = async () => {
    if (!classCode || !user?.token || analyzing) return;
    const sequence = analysisSequence.current + 1;
    analysisSequence.current = sequence;
    setAnalyzing(true);
    setAnalysisError("");
    setAnalysis(null);
    setAnalysisCollapsed(false);
    const llm = getLlm();
    try {
      const result = await api.aiReviewAnalysis(
        classCode,
        0,
        String(llm?.key || "").trim(),
        String(llm?.base || "").trim(),
        String(llm?.model || "").trim(),
      );
      if (sequence !== analysisSequence.current) return;
      setAnalysis(result);
    } catch (requestError) {
      if (sequence !== analysisSequence.current) return;
      if (!handleAuthError?.(requestError)) {
        setAnalysisError(requestError?.message || "AI 分析失败，请稍后重试");
      }
    } finally {
      if (sequence === analysisSequence.current) setAnalyzing(false);
    }
  };

  const analyzeQuestion = async (qid) => {
    if (!classCode || !user?.token) return;
    const sequence = questionSequence.current + 1;
    questionSequence.current = sequence;
    setQuestionModal({
      qid,
      loading: true,
      data: null,
      error: "",
      stem: "",
      images: [],
    });

    api.question(qid, { Authorization: `Bearer ${user.token}` })
      .then((question) => {
        if (sequence !== questionSequence.current) return;
        setQuestionModal((current) => (
          current?.qid === qid
            ? {
              ...current,
              stem: String(question?.stem || ""),
              images: Array.isArray(question?.images) ? question.images : [],
            }
            : current
        ));
      })
      .catch((requestError) => {
        handleAuthError?.(requestError);
      });

    const llm = getLlm();
    try {
      const result = await api.aiReviewQuestion(
        classCode,
        qid,
        1,
        String(llm?.key || "").trim(),
        String(llm?.base || "").trim(),
        String(llm?.model || "").trim(),
        user.token,
      );
      if (sequence !== questionSequence.current) return;
      setQuestionModal((current) => (
        current?.qid === qid
          ? { ...current, loading: false, data: result, error: "" }
          : current
      ));
    } catch (requestError) {
      if (sequence !== questionSequence.current) return;
      if (!handleAuthError?.(requestError)) {
        setQuestionModal((current) => (
          current?.qid === qid
            ? {
              ...current,
              loading: false,
              data: null,
              error: requestError?.message || "AI 分析失败，请稍后重试",
            }
            : current
        ));
      }
    }
  };

  const closeQuestionModal = () => {
    questionSequence.current += 1;
    setQuestionModal(null);
  };

  const llmKeyReady = Boolean(String(getLlm()?.key || "").trim());

  return (
    <section className="review-list" aria-label="讲评清单">
      <style>{`
        .review-list { margin-top: 20px; }
        .review-list-head { display: flex; align-items: center; gap: 10px;
          flex-wrap: wrap; margin-bottom: 10px; }
        .review-list-head h2 { flex: 0 0 auto; margin: 0; font-size: 18px; }
        .review-list-head-actions { display: flex; align-items: center;
          gap: 10px; flex-wrap: wrap; justify-content: flex-end;
          margin-left: auto; min-width: 0; }
        .review-list-meta { color: var(--ink-3);
          font-size: 12px; }
        .review-list-stale { margin: 0 0 10px; color: #b45309;
          font-size: 13px; }
        .review-list-error { display: flex; align-items: center; gap: 10px;
          flex-wrap: wrap; margin: 0 0 10px; color: var(--bad);
          font-size: 13px; }
        .review-list-loading { color: var(--ink-3); font-size: 13px; }
        .review-list-loading p { margin: 3px 0 0; font-size: 12px; }
        .review-list-scroll { width: 100%; overflow-x: auto;
          -webkit-overflow-scrolling: touch; border: 1px solid var(--line);
          border-radius: 10px; }
        .review-list-table { width: 100%; min-width: 900px;
          border-collapse: collapse; table-layout: fixed; font-size: 13px; }
        .review-list-table .review-col-check { width: 3.5%; }
        .review-list-table .review-col-rank { width: 4.5%; }
        .review-list-table .review-col-qid { width: 11%; }
        .review-list-table .review-col-wrong { width: 6.5%; }
        .review-list-table .review-col-devices { width: 7.5%; }
        .review-list-table .review-col-rate { width: 6.5%; }
        .review-list-table .review-col-time { width: 7.5%; }
        .review-list-table .review-col-errors { width: 15%; }
        .review-list-table .review-col-reason { width: 20%; }
        .review-list-table .review-col-actions { width: 18%; }
        .review-list-table th, .review-list-table td {
          padding: 7px 12px; border-bottom: 1px solid var(--line);
          text-align: left; vertical-align: middle; }
        .review-list-table th:nth-child(n+2):not(:nth-child(3)):not(:nth-child(9)):not(:nth-child(10)),
        .review-list-table td:nth-child(n+2):not(:nth-child(3)):not(:nth-child(9)):not(:nth-child(10)) {
          text-align: center; }
        /* 题号与表头严格左对齐：去掉按钮内边距造成的偏移 */
        .review-list-table .review-qid { text-align: left; }
        .review-list-table th:nth-child(3) { text-align: left; }
        .review-list-table .qid-button { display: inline-block; padding: 0;
          background: none; border: 0; color: var(--accent);
          font: inherit; font-weight: 600; cursor: pointer; text-align: left; }
        .review-list-table .qid-button:hover { text-decoration: underline; }
        .review-list-table .review-row-actions,
        .review-list-table .review-row-actions-head {
          text-align: right !important; white-space: nowrap; }
        .review-list-table .review-row-actions { text-align: right;
          white-space: nowrap; }
        .review-list-table .review-row-actions > .btn + .btn { margin-left: 6px; }
        .review-list-table .review-row-actions .btn { white-space: nowrap;
          height: 30px; min-height: 30px; padding: 0 10px; font-size: 12px; }
        .review-list-table th { background: var(--paper-2); color: var(--ink-2);
          font-weight: 600; white-space: nowrap; }
        .review-list-table tbody tr:last-child td { border-bottom: 0; }
        .review-list-table .review-select-all,
        .review-archive-table .review-select-all { position: relative; display: inline-grid;
          width: 16px; height: 16px; padding: 0; place-items: center;
          border: 1px solid var(--line-2); border-radius: 3px;
          background: var(--paper); color: transparent; cursor: pointer; }
        .review-list-table .review-select-all[aria-checked="true"],
        .review-archive-table .review-select-all[aria-checked="true"] {
          border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
        .review-list-table .review-select-all[aria-checked="true"]::after,
        .review-archive-table .review-select-all[aria-checked="true"]::after {
          content: "✓"; font-size: 12px; line-height: 1; }
        .review-list-table .num { text-align: right; white-space: nowrap; }
        .review-list-table .review-qid { white-space: nowrap; }
        .review-list-table .review-errors { white-space: normal; }
        .review-list-table .review-reason {
          width: auto; min-width: 170px; white-space: normal;
          word-break: normal; overflow-wrap: break-word; line-height: 1.6; }
        .review-list-table .qid-button,
        .review-archive-table .qid-button { border: 0; padding: 0; background: none;
          color: var(--accent); font: inherit; font-weight: 600;
          text-decoration: underline; text-underline-offset: 3px;
          cursor: pointer; }
        .review-list-table .review-qid-actions { display: flex;
          align-items: center; gap: 4px; margin-top: 5px;
          white-space: nowrap; }
        .review-list-table .review-qid-ai { display: inline-flex; }
        .review-list-selection { display: flex; align-items: center; gap: 8px;
          flex-wrap: wrap; padding: 9px 3px 0; }
        .review-list-actions { display: flex; align-items: center; gap: 8px;
          flex-wrap: wrap; margin-top: 12px; padding: 12px;
          border: 1px solid var(--line); border-radius: 10px;
          background: var(--paper-2); }
        .review-archive-note { margin: 0 0 12px; color: var(--ink-3);
          font-size: 12px; line-height: 1.6; }
        .review-archive-scroll { width: 100%; overflow-x: auto;
          border: 1px solid var(--line); border-radius: 9px; }
        .review-archive-table { width: 100%; min-width: 520px;
          border-collapse: collapse; table-layout: fixed; font-size: 13px; }
        .review-archive-table .review-archive-col-check { width: 42px; }
        .review-archive-table .review-archive-col-actions { width: 190px; }
        .review-archive-table th, .review-archive-table td {
          padding: 10px 12px; border-bottom: 1px solid var(--line);
          text-align: left; vertical-align: middle; }
        .review-archive-table th { background: var(--paper-2); color: var(--ink-2);
          font-weight: 600; white-space: nowrap; }
        .review-archive-table tbody tr:last-child td { border-bottom: 0; }
        .review-archive-meta { min-width: 0; color: var(--ink);
          overflow-wrap: anywhere; }
        .review-archive-meta span { color: var(--ink-3); }
        .review-archive-actions { display: flex; align-items: center;
          justify-content: space-between; gap: 10px; flex-wrap: wrap;
          margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
        .review-archive-selection { display: flex; align-items: center;
          gap: 8px; color: var(--ink-3); font-size: 12px; }
        .review-archive-bulk { display: flex; align-items: center;
          gap: 8px; flex-wrap: wrap; margin-left: auto; }
        .review-archive-row-actions { display: flex; align-items: center;
          justify-content: flex-end; gap: 6px; }
        .review-archive-confirm-copy { margin: 0 0 18px; color: var(--ink-2);
          font-size: 13px; line-height: 1.7; }
        .review-archive-confirm-actions { display: flex; justify-content: flex-end;
          gap: 8px; }
        .review-archive-empty, .review-archive-loading {
          margin: 0; padding: 22px 12px; color: var(--ink-3);
          font-size: 13px; text-align: center; }
        .review-ai-action { display: flex; flex-direction: column;
          align-items: flex-end; gap: 3px; }
        .review-ai-no-key { color: var(--ink-3); font-size: 11px; }
        .review-ai-running { margin: 0 0 12px; padding: 10px 12px;
          border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--line));
          border-radius: 9px; background: var(--paper-2);
          color: var(--ink-2); font-size: 13px; }
        .review-ai-card { margin: 0 0 14px; padding: 15px 16px 12px;
          border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--line));
          border-radius: 12px; background: var(--paper);
          box-shadow: 0 8px 24px rgba(37, 99, 235, 0.06); }
        .review-ai-card-head { display: flex; align-items: flex-start;
          justify-content: space-between; gap: 16px; }
        .review-ai-kicker { color: var(--accent); font-size: 11px;
          font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
        .review-ai-summary { margin: 5px 0 12px; color: var(--ink);
          font-size: 16px; font-weight: 650; line-height: 1.55; }
        .review-ai-card-actions { display: flex; gap: 6px; flex: 0 0 auto; }
        .review-ai-section { padding-top: 10px; border-top: 1px solid var(--line); }
        .review-ai-section + .review-ai-section { margin-top: 8px; }
        .review-ai-section h3 { margin: 0 0 6px; color: var(--ink-2);
          font-size: 12px; letter-spacing: .04em; }
        .review-ai-plan, .review-ai-list { margin: 0; padding-left: 22px;
          color: var(--ink-2); font-size: 13px; line-height: 1.7; }
        .review-ai-plan li, .review-ai-list li { padding-left: 2px; }
        .review-ai-plan li::marker { color: var(--ink-3); }
        .review-ai-qid { border: 0; padding: 0; background: none;
          color: var(--accent); font: inherit; font-weight: 650;
          text-decoration: underline; text-underline-offset: 3px;
          cursor: pointer; }
        .review-ai-source { margin: 12px 0 0; padding-top: 9px;
          border-top: 1px dashed var(--line); color: var(--ink-3);
          font-size: 11px; line-height: 1.55; }
        .review-ai-source.is-rule { color: #9a5b09; }
        .review-ai-empty { margin: 0; color: var(--ink-3); font-size: 13px; }
        .review-followup { margin-top: 14px; padding-top: 12px;
          border-top: 1px solid var(--line); }
        .review-followup-head { display: flex; align-items: baseline;
          justify-content: space-between; gap: 12px; margin-bottom: 9px; }
        .review-followup-head h3 { margin: 0; color: var(--ink-2);
          font-size: 13px; letter-spacing: .04em; }
        .review-followup-log { display: grid; gap: 8px;
          max-height: 300px; overflow-y: auto; overscroll-behavior: contain;
          scrollbar-width: thin; }
        .review-followup-empty { margin: 0; padding: 9px 0;
          color: var(--ink-3); font-size: 12px; }
        .review-followup-message { min-width: 0; padding: 9px 11px;
          border: 1px solid var(--line); border-radius: 9px;
          background: var(--paper); }
        .review-followup-message.is-assistant {
          border-color: color-mix(in srgb, var(--accent) 20%, var(--line));
          background: var(--paper-2); }
        .review-followup-label { margin-bottom: 4px; color: var(--ink-3);
          font-size: 10px; font-weight: 700; letter-spacing: .06em; }
        .review-followup-text { margin: 0; color: var(--ink-2);
          font-size: 13px; line-height: 1.65; white-space: pre-wrap;
          overflow-wrap: anywhere; }
        .review-followup-text.is-pending { color: var(--ink-3); }
        .review-followup-error-row { display: flex; align-items: center;
          justify-content: space-between; gap: 10px; color: var(--bad);
          font-size: 12px; }
        .review-followup-note { margin: 6px 0 0; color: #9a5b09;
          font-size: 11px; }
        .review-followup-compose { display: flex; align-items: flex-end;
          gap: 8px; margin-top: 9px; }
        .review-followup-compose textarea {
          flex: 1 1 auto; min-width: 0; resize: vertical; min-height: 54px;
          border: 1px solid var(--line-2); border-radius: 8px;
          padding: 8px 10px; color: var(--ink); background: var(--paper);
          font: inherit; font-size: 13px; line-height: 1.55; }
        .review-followup-compose textarea:focus {
          outline: 2px solid var(--accent-wk); border-color: var(--accent); }
        .review-question-body { display: grid; gap: 14px; }
        .review-question-stem { margin: 0; padding: 9px 11px;
          border: 1px solid var(--line); border-radius: 8px;
          background: var(--paper-2); color: var(--ink-3);
          font-size: 12px; line-height: 1.6; overflow-wrap: anywhere;
          display: -webkit-box; -webkit-line-clamp: 3;
          -webkit-box-orient: vertical; overflow: hidden; }
        .review-question-stem span { color: var(--ink-2); font-weight: 650; }
        .review-question-loading { margin: 0; padding: 24px 12px;
          color: var(--ink-3); text-align: center; font-size: 13px; }
        .review-question-result { display: grid; gap: 12px; }
        .review-question-section { padding-top: 11px;
          border-top: 1px solid var(--line); }
        .review-question-section h3 { margin: 0 0 7px; color: var(--ink-2);
          font-size: 12px; letter-spacing: .04em; }
        .review-question-section p { margin: 0; color: var(--ink);
          font-size: 14px; line-height: 1.65; }
        .review-question-actions { display: flex; align-items: center;
          gap: 8px; padding-top: 2px; }
        .review-question-note { margin: 0; color: #9a5b09;
          font-size: 11px; line-height: 1.55; }
        @media (max-width: 640px) {
          .review-list { margin-top: 16px; }
          .review-list-head h2 { font-size: 17px; }
          .review-list-actions { align-items: stretch; }
          .review-ai-action { align-items: flex-start; }
          .review-ai-card-head { flex-direction: column; }
          .review-ai-card-actions { align-self: stretch; }
          .review-followup-compose { align-items: stretch; flex-direction: column; }
          .review-followup-compose .btn { align-self: flex-end; }
        }
      `}</style>

      <div className="review-list-head">
        <h2>讲评清单</h2>
        <div className="review-list-head-actions">
          <span className="review-list-meta" data-fetched-at={data?.fetched_at || ""}>
            更新于 {updatedAt(data?.fetched_at)}
          </span>
          {Number(data?.archived_count || 0) > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              onClick={openArchived}
            >
              已归档 {data.archived_count} 道
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={() => loadReview(true)}
            disabled={refreshing || loading || !classCode}
          >
            {refreshing ? "刷新中…" : "刷新"}
          </button>
          <div className="review-ai-action">
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              onClick={analyzeReview}
              disabled={analyzing || loading || !classCode || items.length === 0}
              title="找出这批错题的共性知识点、建议先讲哪里、这个班哪里没掌握"
            >
              {analyzing ? "分析中…" : "AI 分析这批错题"}
            </button>
            {!llmKeyReady && (
              <span className="review-ai-no-key">未填 AI Key，先用规则建议</span>
            )}
          </div>
        </div>
      </div>

      {data?.stale && (
        <p className="review-list-stale">
          云端暂时连不上，显示的是 {data.fetched_at} 的数据
        </p>
      )}
      {error && (
        <div className="review-list-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={() => loadReview(false)}
            disabled={loading}
          >
            重试
          </button>
        </div>
      )}
      {analysisError && (
        <p className="review-list-error" role="alert">{analysisError}</p>
      )}
      {analyzing && (
        <p className="review-ai-running" role="status" aria-live="polite">
          AI 正在分析这批错题…
        </p>
      )}
      {!analysisCollapsed && (
        <ReviewAnalysisCard
          result={analysis}
          busy={analyzing}
          onReanalyze={analyzeReview}
          onCollapse={() => setAnalysisCollapsed(true)}
          onPreview={setPreviewQid}
          classCode={classCode}
          user={user}
          handleAuthError={handleAuthError}
        />
      )}

      {loading && !data ? (
        <div className="review-list-loading">
          <div>正在读取讲评清单…</div>
          <p>首次需要从云端取数，最多等 30 秒</p>
        </div>
      ) : items.length === 0 ? (
        <div className="dim sm">还没有作答数据。</div>
      ) : (
        <>
          <div className="review-list-selection">
            <span className="xs dim">已选 {selectedQids.length} 道</span>
          </div>
          <div className="review-list-scroll">
            <table className="review-list-table">
              <colgroup>
                <col className="review-col-check" />
                <col className="review-col-rank" />
                <col className="review-col-qid" />
                <col className="review-col-wrong" />
                <col className="review-col-devices" />
                <col className="review-col-rate" />
                <col className="review-col-time" />
                <col className="review-col-errors" />
                <col className="review-col-reason" />
                <col className="review-col-actions" />
              </colgroup>
              <thead>
                <tr>
                  {HEADERS.map((header, index) => (
                    <th
                      key={`${header}-${index}`}
                      className={
                        index === 8
                          ? "review-reason"
                          : index >= 1 && index <= 6
                            ? "num"
                            : ""
                      }
                    >
                      {index === 0 ? (
                        <button
                          type="button"
                          className="review-select-all"
                          role="checkbox"
                          aria-checked={allSelected}
                          aria-label="全选讲评题目"
                          onClick={toggleAll}
                        >
                        </button>
                      ) : header}
                    </th>
                  ))}
                  <th className="review-row-actions-head">操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((item) => {
                  const qid = item.qid;
                  const checked = selectedIds.includes(qid);
                  return (
                    <tr key={`${item.rank}-${qid}`}>
                      <td>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOne(qid)}
                          aria-label={`选择题目 ${qid}`}
                        />
                      </td>
                      <td className="num">{item.rank}</td>
                      <td className="review-qid">
                        <button
                          type="button"
                          className="qid-button"
                          onClick={() => setPreviewQid(qid)}
                          title="点击预览题目"
                        >
                          {qid}
                        </button>
                      </td>
                      <td className="num">{item.wrong_devices}</td>
                      <td className="num">{item.devices}</td>
                      <td className="num">{percent(item.wrong_rate)}</td>
                      <td className="num">{seconds(item.avg_use_sec)}</td>
                      <td className="review-errors">{errorTypes(item)}</td>
                      <td className="review-reason">{item.reason || "—"}</td>
                      <td className="review-row-actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-quiet review-qid-ai"
                          onClick={() => analyzeQuestion(qid)}
                          disabled={questionModal?.qid === qid && questionModal.loading}
                        >
                          AI 讲这题
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-quiet"
                          onClick={() => archiveItems([qid])}
                          disabled={archiveBusy}
                        >
                          归档
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {items.length > FOLD_LIMIT && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                aria-expanded={listExpanded}
                onClick={() => setListExpanded((v) => !v)}
              >
                {listExpanded ? `收起，只看前 ${FOLD_LIMIT} 道` : `展开全部 ${items.length} 道`}
              </button>
              <span className="xs dim">
                {listExpanded ? `共 ${items.length} 道` : `显示 ${Math.min(FOLD_LIMIT, items.length)} / ${items.length} 道`}
              </span>
            </div>
          )}

          {selectedQids.length > 0 && (
            <div className="review-list-actions">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={favoriteSelected}
                disabled={favoriteBusy}
              >
                {favoriteBusy ? "收藏中…" : "收藏选中"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => archiveItems(selectedQids)}
                disabled={archiveBusy}
              >
                {archiveBusy ? "归档中…" : "归档选中"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={exportExcel}
                disabled={exporting}
              >
                {exporting ? "导出中…" : "导出 Excel"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setExportOpen(true)}
              >
                导出 PDF
              </button>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                onClick={() => setSelectedIds([])}
              >
                清空选择
              </button>
            </div>
          )}
        </>
      )}

      {archivedOpen && !previewQid && !removeConfirmQids.length && (
        <Modal
          title={`已归档 ${archivedItems.length} 道`}
          width={640}
          onClose={() => {
            setArchivedOpen(false);
            setArchivedSelectedIds([]);
          }}
        >
          <p className="review-archive-note">
            归档只是从这里收起来，云端作答和原始记录都还在。
          </p>
          {archivedLoading ? (
            <p className="review-archive-loading">正在读取已归档题目…</p>
          ) : archivedError ? (
            <div className="review-list-error" role="alert">
              <span>{archivedError}</span>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                onClick={openArchived}
              >
                重试
              </button>
            </div>
          ) : archivedItems.length === 0 ? (
            <p className="review-archive-empty">还没有归档的题</p>
          ) : (
            <div className="review-archive-scroll">
              <table className="review-archive-table">
                <colgroup>
                  <col className="review-archive-col-check" />
                  <col />
                  <col className="review-archive-col-actions" />
                </colgroup>
                <thead>
                  <tr>
                    <th>
                      <button
                        type="button"
                        className="review-select-all"
                        role="checkbox"
                        aria-checked={archivedAllSelected}
                        aria-label="全选已归档题目"
                        onClick={toggleAllArchived}
                        disabled={archivedMutationBusy}
                      >
                      </button>
                    </th>
                    <th>题号 / 归档时间</th>
                    <th style={{ textAlign: "right" }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {archivedItems.map((item) => {
                    const key = archiveSelectionKey(item.qid);
                    const checked = archivedSelectedIds.includes(key);
                    const restoringThis = restoringQid === key;
                    return (
                      <tr key={`${item.qid}-${item.archived_at}`}>
                        <td>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleArchivedOne(item.qid)}
                            aria-label={`选择已归档题目 ${item.qid}`}
                            disabled={archivedMutationBusy}
                          />
                        </td>
                        <td className="review-archive-meta">
                          <button
                            type="button"
                            className="qid-button"
                            onClick={() => setPreviewQid(item.qid)}
                            title="点击预览题目"
                          >
                            {item.qid}
                          </button>
                          <span> · {archiveTime(item.archived_at)}</span>
                        </td>
                        <td>
                          <div className="review-archive-row-actions">
                            <button
                              type="button"
                              className="btn btn-sm btn-quiet"
                              onClick={() => restoreArchived([item.qid])}
                              disabled={archivedMutationBusy}
                            >
                              {restoringThis ? "恢复中…" : "恢复"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-bad"
                              onClick={() => requestRemoveArchived([item.qid])}
                              disabled={archivedMutationBusy}
                            >
                              彻底删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="review-archive-actions">
            <span className="review-archive-selection">
              已选 {archivedSelectedQids.length} 道
            </span>
            <div className="review-archive-bulk">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => restoreArchived(archivedSelectedQids)}
                disabled={
                  archivedMutationBusy || archivedSelectedQids.length === 0
                }
              >
                {restoringQid === "__batch__" ? "恢复中…" : "恢复选中"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                onClick={() => restoreArchived(
                  archivedItems.map((item) => item.qid),
                )}
                disabled={archivedMutationBusy || archivedItems.length === 0}
              >
                {restoringQid === "__batch__" ? "恢复中…" : "恢复全部"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-bad"
                onClick={() => requestRemoveArchived(archivedSelectedQids)}
                disabled={
                  archivedMutationBusy || archivedSelectedQids.length === 0
                }
              >
                彻底删除选中
              </button>
            </div>
          </div>
        </Modal>
      )}
      {removeConfirmQids.length > 0 && (
        <Modal
          title="彻底删除"
          width={480}
          onClose={closeRemoveConfirm}
        >
          <p className="review-archive-confirm-copy">
            彻底删除后，这道题不会再出现在这个班的讲评清单里，也无法恢复。题库里的题目和其它班不受影响。
          </p>
          <div className="review-archive-confirm-actions">
            <button
              type="button"
              className="btn"
              onClick={closeRemoveConfirm}
              disabled={removingQids.length > 0}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={removeArchived}
              disabled={removingQids.length > 0}
            >
              {removingQids.length > 0 ? "删除中…" : "确认删除"}
            </button>
          </div>
        </Modal>
      )}
      {questionModal && (
        <Modal
          title={`AI 讲这题 · ${questionModal.qid}`}
          width={720}
          className="review-question-modal"
          onClose={closeQuestionModal}
        >
          <div className="review-question-body">
            <p className="review-question-stem">
              <span>题干摘要：</span>
              {questionModal.stem
                ? <Formula text={questionModal.stem} />
                : "题目摘要读取中…"}
            </p>
            <QuestionImages images={questionModal.images} compact />

            {questionModal.loading ? (
              <p className="review-question-loading" role="status" aria-live="polite">
                AI 正在分析这道题…
              </p>
            ) : questionModal.error ? (
              <p className="review-list-error" role="alert">{questionModal.error}</p>
            ) : questionModal.data ? (
              <div className="review-question-result" aria-live="polite">
                <section className="review-question-section">
                  <h3>一句话结论</h3>
                  <p><strong><AiText text={questionModal.data.summary || "—"} /></strong></p>
                </section>
                <section className="review-question-section">
                  <h3>学生为什么会错</h3>
                  <AnalysisList items={questionModal.data.why_students_miss} />
                </section>
                <section className="review-question-section">
                  <h3>该怎么讲</h3>
                  <AnalysisList items={questionModal.data.how_to_teach} ordered />
                </section>
                <section className="review-question-section">
                  <h3>易错点</h3>
                  <AnalysisList items={questionModal.data.pitfalls} />
                </section>
                <section className="review-question-section">
                  <h3>可以这样问学生</h3>
                  <AnalysisList items={questionModal.data.ask_students} />
                </section>
              </div>
            ) : null}

            <div className="review-question-actions">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => analyzeQuestion(questionModal.qid)}
                disabled={questionModal.loading}
              >
                重新分析
              </button>
            </div>
            {questionModal.data?.source === "rule" && questionModal.data.note && (
              <p className="review-question-note">{questionModal.data.note}</p>
            )}
          </div>
        </Modal>
      )}
      {previewQid && (
        <SolutionModal qid={previewQid} onClose={() => setPreviewQid(null)} />
      )}
      {exportOpen && (
        <ExportDialog
          ids={selectedQids}
          userId={user.user_id}
          title="讲评清单"
          onClose={() => setExportOpen(false)}
        />
      )}
    </section>
  );
}
