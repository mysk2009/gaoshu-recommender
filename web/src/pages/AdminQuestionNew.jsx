import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Formula from "../components/Formula";
import KpCombobox from "../components/KpCombobox";
import { formulaIssuesForField, normalizeSolution } from "../components/PreviewCard";
import * as api from "../lib/api";
import { getAdminToken, getLlm } from "../lib/store";

const LEVEL_OPTIONS = [
  { value: 0, label: "L0 套公式一步出结果" },
  { value: 1, label: "L1 一次单步变形" },
  { value: 2, label: "L2 常规课后题（两步以内）" },
  { value: 3, label: "L3 需要技巧（换元/分部/放缩）" },
  { value: 4, label: "L4 综合（多知识点或分类讨论）" },
  { value: 5, label: "L5 竞赛/压轴" },
];
const FIELD_LABELS = { stem: "题干", answer: "答案", solution: "解析" };
const CARD_MIN_MS = 320;

const EMPTY = {
  stem: "",
  answer: "",
  solution: "",
  kp_main: "",
  level: "2",
  source: "",
};

function validLevel(value) {
  return value !== "" && value != null
    && LEVEL_OPTIONS.some((item) => item.value === Number(value));
}

function percentage(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `${Math.round(number * 100)}%` : "未提供";
}

function flattenKnowledgePoints(topics) {
  const values = [];
  const seen = new Set();
  const add = (value) => {
    const text = String(value || "").trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    values.push(text);
  };
  (topics?.chapters || []).forEach((chapter) => {
    (chapter.children || []).forEach((section) => {
      (section.kps || []).forEach((item) => add(typeof item === "string" ? item : item?.kp));
    });
  });
  (topics?.kps || []).forEach((item) => add(typeof item === "string" ? item : item?.kp));
  return values;
}

function PreviewField({ item, field, label }) {
  const issues = formulaIssuesForField(item, field);
  const steps = normalizeSolution(item.solution);
  const text = field === "solution" ? steps.join("\n") : String(item[field] || "");
  return (
    <div className="preview-card-field manual-preview-field">
      <div className="preview-card-label">{label}</div>
      <div className={`preview-card-render manual-preview-render${issues.length ? " is-invalid" : ""}`}>
        {field === "solution" ? (
          steps.length ? (
            <ol className="preview-card-solution">
              {steps.map((step, index) => (
                <li key={`${field}-${index}`}>
                  <em>{String(index + 1).padStart(2, "0")}</em>
                  <span><Formula text={step} /></span>
                </li>
              ))}
            </ol>
          ) : <span className="preview-card-empty">无解析</span>
        ) : <Formula text={text} block />}
      </div>
      {issues.length > 0 && (
        <div className="preview-formula-errors">
          {issues.map((issue, index) => (
            <div
              className={`preview-formula-error${issue.kind === "unwrapped" ? " is-unwrapped" : ""}`}
              key={`${field}-${index}`}
            >
              <span className="preview-formula-error-badge">
                {issue.kind === "unwrapped" ? "公式未用 $ 包裹" : "公式渲染失败"}
              </span>
              <code>{issue.raw}</code>
              <span className="preview-formula-error-detail">{issue.error}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AiStatusCard({ card, onClose }) {
  if (!card) return null;
  return (
    <div className="import-ai-card-backdrop" role="presentation">
      <section
        className={`import-ai-card manual-ai-card is-${card.status}`}
        role="dialog"
        aria-modal="false"
        aria-live="polite"
        aria-label={`${card.label}进度`}
      >
        <div className="import-ai-card-title">
          {card.status === "running" ? (
            <>
              <span className="import-ai-spinner" aria-hidden="true" />
              <span>正在 {card.label}…</span>
            </>
          ) : (
            <span>{card.label}{card.status === "error" ? "失败" : "完成"}</span>
          )}
        </div>
        {card.status === "running" ? (
          <div className="import-ai-card-progress">{card.stage || "正在处理…"}</div>
        ) : (
          <>
            {card.summary && <div className="import-ai-card-progress">{card.summary}</div>}
            {card.results?.length > 0 && (
              <div className="manual-ai-result-list">
                {card.results.map((result, index) => (
                  <div className="manual-ai-result" key={`${result.label}-${index}`}>
                    <strong>{result.label}</strong>
                    <span>{result.value}</span>
                    {result.detail && <small>{result.detail}</small>}
                  </div>
                ))}
              </div>
            )}
            {card.changes?.length > 0 && (
              <div className="manual-ai-changes">
                <div className="manual-ai-changes-title">改了 {card.changes.length} 处</div>
                {card.changes.map((change, index) => (
                  <div className="manual-ai-change" key={`${change.field}-${index}`}>
                    <strong>{FIELD_LABELS[change.field] || change.field}</strong>
                    <code>{change.before || "（空）"}</code>
                    <span aria-hidden="true">→</span>
                    <code>{change.after || "（空）"}</code>
                  </div>
                ))}
              </div>
            )}
            {card.detectedErrors?.length > 0 && (
              <div className="manual-ai-detected-errors">
                <div className="manual-ai-changes-title">检测到格式错误</div>
                {card.detectedErrors.map((item, index) => (
                  <div key={`${item.field}-${index}`}>
                    <strong>{FIELD_LABELS[item.field] || item.field}</strong>：{item.error}
                  </div>
                ))}
              </div>
            )}
            {card.failure && (
              <div className="manual-ai-failure" role="alert">{card.failure}</div>
            )}
            {card.keyMissing && (
              <div className="manual-ai-key-missing">
                先在 <Link to="/settings">设置</Link> 里填 AI Key。
              </div>
            )}
            <div className="import-ai-card-actions">
              <button type="button" className="btn btn-sm" onClick={onClose}>关闭</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default function AdminQuestionNew() {
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [kpOptions, setKpOptions] = useState([]);
  const [kpLoadError, setKpLoadError] = useState("");
  const [kpSelectionVersion, setKpSelectionVersion] = useState(0);
  const [hasAiKey, setHasAiKey] = useState(() => Boolean(getLlm().key));
  const [aiCard, setAiCard] = useState(null);
  const [aiSuggestion, setAiSuggestion] = useState(null);
  const [previewVisible, setPreviewVisible] = useState(false);
  const cardStartedRef = useRef(0);

  useEffect(() => {
    let active = true;
    api.topics()
      .then((data) => {
        if (active) setKpOptions(flattenKnowledgePoints(data));
      })
      .catch((error) => {
        if (active) setKpLoadError(error?.message || "知识点加载失败");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const syncKey = () => setHasAiKey(Boolean(getLlm().key));
    syncKey();
    const timer = window.setInterval(syncKey, 400);
    window.addEventListener("storage", syncKey);
    window.addEventListener("focus", syncKey);
    document.addEventListener("visibilitychange", syncKey);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", syncKey);
      window.removeEventListener("focus", syncKey);
      document.removeEventListener("visibilitychange", syncKey);
    };
  }, []);

  const solutionSteps = useMemo(() => normalizeSolution(form.solution), [form.solution]);
  const hasContent = Boolean(
    form.stem.trim() || form.answer.trim() || solutionSteps.length,
  );
  const canSave = Boolean(form.stem.trim() && form.answer.trim() && solutionSteps.length);
  const previewItem = useMemo(() => ({
    stem: form.stem,
    answer: form.answer,
    solution: solutionSteps,
    kp_main: form.kp_main,
    level: validLevel(form.level) ? Number(form.level) : 2,
    type: "calc",
  }), [form.stem, form.answer, form.kp_main, form.level, solutionSteps]);

  const setField = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    if (field === "kp_main" || field === "level") {
      setAiSuggestion((current) => (
        current ? {
          ...current,
          kpApplied: field === "kp_main" ? false : current.kpApplied,
          levelApplied: field === "level" ? false : current.levelApplied,
        } : current
      ));
    }
  };

  const showKeyMissingCard = (label) => {
    setAiCard({
      label,
      status: "error",
      summary: "还没有配置 AI Key",
      keyMissing: true,
      failure: "",
    });
  };

  const startCard = (label, stage) => {
    cardStartedRef.current = window.performance.now();
    setAiCard({ label, status: "running", stage });
  };

  const finishCard = async (payload) => {
    const elapsed = window.performance.now() - cardStartedRef.current;
    if (elapsed < CARD_MIN_MS) {
      await new Promise((resolve) => window.setTimeout(resolve, CARD_MIN_MS - elapsed));
    }
    setAiCard((current) => (current ? { ...current, ...payload } : current));
  };

  const runAiTagging = async () => {
    if (!hasContent) return;
    const llm = getLlm();
    if (!llm.key) {
      setHasAiKey(false);
      showKeyMissingCard("AI 标知识点 + 难度");
      return;
    }
    const token = String(getAdminToken() || "").trim();
    const item = {
      line: 1,
      stem: form.stem,
      answer: form.answer,
      solution: solutionSteps.join("\n"),
      kp_main: "",
      type: "calc",
      options: {},
    };
    const results = [];
    const failures = [];
    let kpResult = null;
    let levelResult = null;
    startCard("AI 标知识点 + 难度", "正在 AI 标知识点…");
    try {
      const response = await api.adminAutokp([item], token, llm);
      kpResult = response?.results?.[0] || null;
      const kpAccepted = Boolean(
        kpResult?.kp_main && (!kpOptions.length || kpOptions.includes(kpResult.kp_main)),
      );
      if (kpAccepted) {
        setForm((current) => ({ ...current, kp_main: kpResult.kp_main }));
        setKpSelectionVersion((current) => current + 1);
        results.push({
          label: "知识点",
          value: kpResult.kp_main,
          detail: `${kpResult.reason || "模型未写依据"} · 把握度 ${percentage(kpResult.confidence)}`,
        });
      } else {
        setForm((current) => ({ ...current, kp_main: "" }));
        results.push({
          label: "知识点",
          value: kpResult?.need_new ? "未匹配现有知识点" : "未返回合法知识点",
          detail: `${kpResult?.reason || "模型未写依据"} · 把握度 ${percentage(kpResult?.confidence)}`,
        });
        if (kpResult?.reason?.startsWith("调用失败")) failures.push(kpResult.reason);
      }

      setAiCard((current) => (
        current ? { ...current, stage: "知识点已处理，正在 AI 标难度…" } : current
      ));
      const levelResponse = await api.adminAutolevel([item], token, llm);
      levelResult = levelResponse?.results?.[0] || null;
      if (validLevel(levelResult?.level)) {
        const level = Number(levelResult.level);
        setForm((current) => ({ ...current, level: String(level) }));
        results.push({
          label: "难度",
          value: `L${level} ${LEVEL_OPTIONS[level].label.slice(3)}`,
          detail: `${levelResult.reason || "模型未写依据"} · 把握度 ${percentage(levelResult.confidence)}`,
        });
      } else {
        results.push({
          label: "难度",
          value: "未返回合法难度",
          detail: `${levelResult?.reason || "模型未写依据"} · 把握度 ${percentage(levelResult?.confidence)}`,
        });
        if (levelResult?.reason) failures.push(levelResult.reason);
      }

      setAiSuggestion({
        kp: kpResult,
        level: levelResult,
        kpApplied: kpAccepted,
        levelApplied: validLevel(levelResult?.level),
      });
      await finishCard({
        status: failures.length ? "error" : "done",
        summary: failures.length
          ? "AI 已返回建议，但有调用未成功"
          : "AI 结果已填入下拉框，可继续人工修改",
        results,
        failure: failures.join("；"),
      });
    } catch (error) {
      await finishCard({
        status: "error",
        summary: "AI 标注未完成",
        results,
        failure: String(error?.message || "请求失败"),
      });
    }
  };

  const runAutoFormat = async () => {
    if (!hasContent) return;
    const llm = getLlm();
    const hasKey = Boolean(llm.key);
    setHasAiKey(hasKey);
    const token = String(getAdminToken() || "").trim();
    startCard("自动修格式", "正在用本地规则统一公式格式…");
    const changes = [];
    const failures = [];
    const detectedErrors = [];
    let localFormatApplied = false;
    try {
      const formatted = await api.adminFormatOne({
        stem: form.stem,
        answer: form.answer,
        solution: solutionSteps,
      }, token);
      changes.push(...(formatted.changes || []));
      let nextForm = {
        ...form,
        stem: formatted.stem || "",
        answer: formatted.answer || "",
        solution: normalizeSolution(formatted.solution).join("\n"),
      };
      setForm(nextForm);
      localFormatApplied = true;

      const fieldsToFix = [];
      for (const field of ["stem", "answer", "solution"]) {
        const issues = formulaIssuesForField(nextForm, field);
        const error = formatted.errors?.[field] || issues[0]?.error || "";
        if (!error && !issues.length) continue;
        detectedErrors.push({
          field,
          error: error || issues.map((issue) => issue.error).join("；"),
        });
        fieldsToFix.push({
          line: 1,
          field,
          text: field === "solution" ? nextForm.solution : nextForm[field],
          error,
        });
      }

      if (!hasKey) {
        await finishCard({
          status: "done",
          summary: `已完成本地格式转换（${changes.length} 处）；AI 语法修需要先在设置里填 Key`,
          changes,
          detectedErrors,
          keyMissing: true,
        });
        return;
      }

      if (fieldsToFix.length) {
        setAiCard((current) => (
          current
            ? {
              ...current,
              stage: `本地规则已整理，正在修 KaTeX 语法（${fieldsToFix.length} 个字段）…`,
            }
            : current
        ));
        const fixed = await api.adminFixLatex(fieldsToFix, token, llm);
        for (const result of fixed.results || []) {
          if (result.ok) {
            const currentText = result.field === "solution"
              ? nextForm.solution
              : nextForm[result.field];
            if (result.changed && result.text !== currentText) {
              changes.push({
                field: result.field,
                before: currentText,
                after: result.text,
              });
            }
            nextForm = { ...nextForm, [result.field]: result.text };
          } else {
            failures.push(`${FIELD_LABELS[result.field] || result.field}：${result.reason || "KaTeX 修复失败"}`);
          }
        }
      }

      setForm(nextForm);
      const summary = failures.length
        ? `已完成本地格式转换（${changes.length} 处）；AI 语法修仍有 ${failures.length} 个字段需要手工处理`
        : changes.length
          ? `已修改 ${changes.length} 处，公式已写回表单`
          : "格式已经规范，没有需要修改的地方";
      await finishCard({
        status: "done",
        summary,
        changes,
        detectedErrors,
        failure: failures.join("；"),
      });
    } catch (error) {
      await finishCard({
        status: localFormatApplied ? "done" : "error",
        summary: localFormatApplied
          ? `已完成本地格式转换（${changes.length} 处）；AI 语法修未完成`
          : "自动修格式未完成",
        changes,
        detectedErrors,
        failure: String(error?.message || "请求失败"),
      });
    }
  };

  const runPreview = async () => {
    if (!hasContent) return;
    startCard("预览", "正在生成学生端同款排版…");
    setPreviewVisible(true);
    await finishCard({
      status: "done",
      summary: "预览已生成，没有写入题库",
      results: [{
        label: "当前内容",
        value: `${form.stem.trim() ? "题干" : "无题干"} / ${form.answer.trim() ? "答案" : "无答案"} / ${solutionSteps.length ? `${solutionSteps.length} 步解析` : "无解析"}`,
        detail: `知识点：${form.kp_main || "待打标"} · 难度：L${form.level}`,
      }],
    });
  };

  const submit = async (event) => {
    event.preventDefault();
    setMessage("");
    if (!form.stem.trim() || !form.answer.trim()) {
      setMessage("题干和答案都要填");
      return;
    }
    if (!solutionSteps.length) {
      setMessage("解析至少要写一步");
      return;
    }
    setBusy(true);
    try {
      const result = await api.createQuestion({
        stem: form.stem,
        answer: form.answer,
        solution: solutionSteps,
        kp_main: form.kp_main || null,
        level: Number(form.level),
        source: form.source || null,
      }, api.editorHeaders(getAdminToken(), null));
      setMessage(`已入库：${result.id}`);
      setForm(EMPTY);
      setAiSuggestion(null);
      setPreviewVisible(false);
    } catch (error) {
      setMessage(error?.message || "入库失败");
    } finally {
      setBusy(false);
    }
  };

  const aiDisabledVisual = !hasAiKey || !hasContent;

  return (
    <div className="admin-tool-page manual-question-page">
      <Link className="admin-tool-back" to="/admin/import">← 返回导入页</Link>
      <section className="admin-tool-card">
        <h1>手工加一道题</h1>
        <p>临时补一道、纠错后补录，不用碰任何文件。</p>
        <form className="admin-tool-form" onSubmit={submit}>
          <label className="field">
            <span>题干</span>
            <textarea
              className="textarea"
              value={form.stem}
              onChange={(event) => setField("stem", event.target.value)}
            />
          </label>
          <label className="field">
            <span>答案</span>
            <input
              className="input"
              value={form.answer}
              onChange={(event) => setField("answer", event.target.value)}
            />
          </label>
          <div className="field manual-kp-field">
            <span>知识点</span>
            <KpCombobox
              value={form.kp_main}
              options={kpOptions}
              title={aiSuggestion?.kp?.reason || "检索知识点"}
              selectionVersion={kpSelectionVersion}
              onChange={(value) => setField("kp_main", value)}
            />
            <small className="manual-field-hint">
              {kpLoadError || `共 ${kpOptions.length} 个可选知识点`}
            </small>
          </div>
          <label className="field">
            <span>难度</span>
            <div className="manual-level-cell">
              <select
                className="input select manual-level-select"
                value={validLevel(form.level) ? String(form.level) : "2"}
                onChange={(event) => setField("level", event.target.value)}
              >
                {LEVEL_OPTIONS.map((level) => (
                  <option key={level.value} value={level.value}>{level.label}</option>
                ))}
              </select>
              {aiSuggestion?.levelApplied && (
                <span
                  className="import-ai-tag"
                  title={[
                    `AI 建议：L${aiSuggestion.level?.level}`,
                    aiSuggestion.level?.reason || "模型未写依据",
                    `把握度：${percentage(aiSuggestion.level?.confidence)}`,
                  ].join("\n")}
                >
                  AI
                </span>
              )}
            </div>
          </label>
          <label className="field">
            <span>出处（选填）</span>
            <input
              className="input"
              value={form.source}
              onChange={(event) => setField("source", event.target.value)}
            />
          </label>
          <label className="field">
            <span>解析（一行一步）</span>
            <textarea
              className="textarea"
              value={form.solution}
              onChange={(event) => setField("solution", event.target.value)}
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy || !canSave}>
            {busy ? "保存中…" : "保存并入库"}
          </button>
        </form>

        <div className="manual-ai-actions import-preview-actions" aria-label="题目辅助操作">
          <button
            type="button"
            className={`btn manual-ai-button${!hasAiKey ? " is-disabled" : ""}`}
            disabled={!hasContent}
            aria-disabled={aiDisabledVisual}
            onClick={runAiTagging}
          >
            AI 标知识点 + 难度
          </button>
          <button
            type="button"
            className={`btn manual-ai-button${!hasAiKey ? " is-disabled" : ""}`}
            disabled={!hasContent}
            aria-disabled={aiDisabledVisual}
            onClick={runAutoFormat}
          >
            自动修格式
          </button>
          <button
            type="button"
            className="btn btn-quiet manual-ai-button"
            disabled={!hasContent}
            onClick={runPreview}
          >
            预览
          </button>
          {!hasAiKey && hasContent && (
            <Link className="sm import-ai-key-hint" to="/settings">先在设置里填 AI Key</Link>
          )}
        </div>

        {message && (
          <div className={`admin-tool-message ${message.startsWith("已入库") ? "is-ok" : "is-error"}`}>
            {message}
          </div>
        )}

        {previewVisible && (
          <section className="preview-card manual-preview-card" aria-label="题目预览">
            <div className="preview-card-meta">
              <span className="preview-card-qid">入库前预览</span>
              <span>难度 L{form.level}</span>
              <span>知识点 {form.kp_main || "待打标"}</span>
            </div>
            <PreviewField item={previewItem} field="stem" label="题干" />
            <PreviewField item={previewItem} field="answer" label="答案" />
            <PreviewField item={previewItem} field="solution" label="解析" />
          </section>
        )}
      </section>
      <AiStatusCard card={aiCard} onClose={() => setAiCard(null)} />
    </div>
  );
}
