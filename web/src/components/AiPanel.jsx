import React, { useState } from "react";
import { Link } from "react-router-dom";
import Markdown from "./Markdown";
import SimilarQuestions from "./SimilarQuestions";
import * as api from "../lib/api";
import { getLlm } from "../lib/store";

const AI_STYLES = `
.ai-panel { min-width: 0; max-width: 100%; overflow-x: hidden; }
.ai-thread { display: flex; flex-direction: column; gap: 11px; width: 100%; max-width: 100%; min-width: 0; margin-top: 14px; }
.ai-turn { display: flex; flex-direction: column; min-width: 0; max-width: 88%; animation: ai-enter 180ms ease-out; }
.ai-turn-user { align-self: flex-end; align-items: flex-end; max-width: 78%; }
.ai-turn-ai { align-self: flex-start; align-items: flex-start; }
.ai-speaker { padding: 0 3px 4px; color: var(--ink-3); font-size: var(--xs); line-height: 1; }
.ai-bubble {
  min-width: 0; max-width: 100%; padding: 12px 14px; border-radius: var(--r);
  color: var(--ink-2); font-size: var(--sm); line-height: 1.85;
  overflow-wrap: anywhere; word-break: break-word; text-align: left;
}
.ai-turn-user .ai-bubble { background: var(--accent-wk); color: var(--ink); }
.ai-turn-ai .ai-bubble { background: var(--paper-2); border: 1px solid var(--line); }
.md-body { min-width: 0; max-width: 100%; }
.md-body > * { min-width: 0; max-width: 100%; }
.md-body > :first-child { margin-top: 0; }
.md-body > :last-child { margin-bottom: 0; }
.md-body p { margin: 0 0 10px; white-space: pre-wrap; }
.md-body ul, .md-body ol { margin: 8px 0 10px; padding-left: 1.45em; }
.md-body li { margin: 3px 0; padding-left: 2px; }
.md-body blockquote {
  margin: 10px 0; padding: 3px 0 3px 12px;
  border-left: 1px solid var(--line-2); color: var(--ink-3);
}
.md-body hr { margin: 12px 0; border: 0; border-top: 1px solid var(--line); }
.md-heading { margin: 12px 0 6px; color: var(--ink); font-weight: 600; }
.md-h1 { font-size: var(--lg); } .md-h2 { font-size: var(--md); } .md-h3 { font-size: var(--sm); }
.md-code {
  padding: 1px 4px; border: 1px solid var(--line); border-radius: 3px;
  background: var(--paper); font-family: var(--font-mono); font-size: .94em;
}
.md-pre {
  max-width: 100%; margin: 10px 0; padding: 10px 12px; overflow-x: auto;
  border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--paper);
  font-size: var(--xs); line-height: 1.65; white-space: pre;
}
.md-pre code { font-family: var(--font-mono); }
.formula-host { min-width: 0; max-width: 100%; }
.formula-fallback {
  padding: 1px 4px; border: 1px solid var(--line); border-radius: 3px;
  background: var(--paper); font-family: var(--font-mono); font-size: .94em;
}
.ai-bubble .katex-display {
  max-width: 100%; margin: 6px 0; padding-bottom: 2px;
  overflow-x: auto; overflow-y: hidden;
}
.ai-typing { display: inline-flex; align-items: center; gap: 5px; height: 22px; min-width: 52px; }
.ai-typing i {
  width: 5px; height: 5px; border-radius: 50%; background: var(--ink-3);
  animation: ai-pulse 220ms ease-in-out infinite alternate;
}
.ai-typing i:nth-child(2) { animation-delay: 70ms; }
.ai-typing i:nth-child(3) { animation-delay: 140ms; }
.ai-variant-list {
  display: flex; flex-direction: column; gap: 10px;
  max-height: min(65vh, 680px); overflow-y: auto; overscroll-behavior: contain;
}
.ai-variant-card {
  width: 100%; box-sizing: border-box; font: inherit; text-align: left;
  padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--r);
  background: var(--paper-2);
}
.ai-variant-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 10px; margin-bottom: 8px;
}
.ai-variant-no {
  color: var(--accent); font-size: var(--xs); font-weight: 600;
  letter-spacing: .04em;
}
.ai-variant-summary { color: var(--ink-3); font-size: var(--xs); line-height: 1.5; }
.ai-variant-answer {
  margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--line-2);
}
@keyframes ai-enter { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: none; } }
@keyframes ai-pulse { from { opacity: .28; } to { opacity: 1; } }
@media (max-width: 640px) {
  .ai-bubble { padding: 10px 12px; }
  .ai-variant-card { padding: 10px 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .ai-turn, .ai-typing i { animation: none; }
}
`;

/** AI 面板：没有 Key 时整块灰掉，但点一下仍能看到「怎么配」。 */
export default function AiPanel({ questionId }) {
  const llm = getLlm();
  const hasKey = !!llm.key;
  const [level, setLevel] = useState(1);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [busySource, setBusySource] = useState("");
  const [err, setErr] = useState("");
  const [history, setHistory] = useState([]);
  const [ask, setAsk] = useState("");
  const [lockMsg, setLockMsg] = useState("");
  // 点过「思路/提示/全过程」之后，思考框就一直摆在那里（没密钥也摆，框里说清怎么配）
  const [started, setStarted] = useState(false);

  const requireKey = (fn) => {
    setStarted(true);
    if (!hasKey) {
      setLockMsg("");
      return;
    }
    fn();
  };

  const run = async (lv) => {
    setBusy(true); setBusySource("explain"); setErr(""); setText("");
    try {
      const r = await api.aiExplain(questionId, lv, llm.key, llm.base, llm.model);
      if (r.fallback) setErr(r.message || "AI 不可用");
      else setText(r.text || "");
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false); setBusySource("");
    }
  };

  const askFollow = async () => {
    if (!ask.trim()) return;
    const next = [...history, { role: "user", content: ask }];
    setHistory(next); setAsk(""); setBusy(true); setBusySource("followup"); setErr("");
    try {
      const r = await api.aiFollowup(questionId, history, ask, llm.key, llm.base, llm.model);
      if (r.fallback) setErr(r.message || "AI 不可用");
      else setHistory([...next, { role: "assistant", content: r.text }]);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false); setBusySource("");
    }
  };


  return (
    <div className="ai-panel" style={{ marginTop: 32, borderTop: "1px solid var(--line)", paddingTop: 20 }}>
      <style>{AI_STYLES}</style>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div className="h3">让 AI 讲这道题</div>
          <div className="dim xs" style={{ marginTop: 2 }}>
            {hasKey ? "用你自己的 Key，费用自付；密钥不上传" : "配置 API Key 后可用"}
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 6 }}>
            {[1, 2, 3].map((lv) => (
              <button
                key={lv} type="button"
                className={`chip ${hasKey && level === lv ? "on" : ""}`}
                style={!hasKey ? { opacity: 0.55 } : undefined}
                onClick={() => { setStarted(true); requireKey(() => { setLevel(lv); run(lv); }); }}
                disabled={hasKey && busy}
                aria-disabled={!hasKey}
              >
                {!hasKey && "🔒 "}{lv === 1 ? "思路" : lv === 2 ? "提示" : "全过程"}
              </button>
            ))}
          </div>
          {!hasKey && (
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => setStarted(true)}>
              没有密钥？
            </button>
          )}
        </div>
      </div>

      {err && <div className="notice" style={{ marginTop: 12, borderLeftColor: "var(--bad)" }}>{err}</div>}
      {started && (
        <div className="ai-thread" style={{ marginTop: 14 }}>
          {!hasKey && (
            <div className="ai-turn ai-turn-ai">
              <span className="ai-speaker">AI</span>
              <div className="ai-bubble">
                还没填模型密钥，这里会显示讲解。密钥只存在这台设备上，不上传；费用由你自己的账号承担。
                <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Link className="btn btn-sm" to="/settings">去设置填密钥</Link>
                  <a className="btn btn-sm btn-quiet" href="https://platform.deepseek.com"
                     target="_blank" rel="noreferrer">去申请一个</a>
                </div>
              </div>
            </div>
          )}
          {hasKey && busy && busySource === "explain" && !text && (
            <div className="ai-turn ai-turn-ai">
              <span className="ai-speaker">AI</span>
              <div className="ai-bubble ai-typing" role="status" aria-label="正在思考">
                <i /><i /><i />
              </div>
            </div>
          )}
          {hasKey && text && (
            <div className="ai-turn ai-turn-ai">
              <span className="ai-speaker">AI</span>
              <div className="ai-bubble"><Markdown text={text} /></div>
            </div>
          )}
        </div>
      )}

      {(history.length > 0 || busySource === "followup") && (
        <div className="ai-thread">
          {history.map((h, i) => {
            const user = h.role === "user";
            return (
              <div key={i} className={`ai-turn ${user ? "ai-turn-user" : "ai-turn-ai"}`}>
                <span className="ai-speaker">{user ? "你" : "AI"}</span>
                <div className="ai-bubble"><Markdown text={h.content} /></div>
              </div>
            );
          })}
          {busy && busySource === "followup" && (
            <div className="ai-turn ai-turn-ai">
              <span className="ai-speaker">AI</span>
              <div className="ai-bubble ai-typing" role="status" aria-label="正在问模型">
                <i /><i /><i />
              </div>
            </div>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap", alignItems: "center" }}>
        <input
          className="input"
          style={{ flex: "1 1 220px", minWidth: 0, height: 42 }}
          placeholder={hasKey ? "接着问这一道题…" : "🔒 配置 API Key 后可追问"}
          value={ask}
          onChange={(e) => setAsk(e.target.value)}
          onFocus={() => { if (!hasKey) requireKey(() => {}); }}
          onKeyDown={(e) => { if (e.key === "Enter") requireKey(askFollow); }}
        />
        <button type="button" className="btn" style={!hasKey ? { opacity: 0.55 } : undefined}
          onClick={() => requireKey(askFollow)} disabled={hasKey && (busy || !ask.trim())}>
          {!hasKey && "🔒 "}问
        </button>
      </div>

      <SimilarQuestions questionId={questionId} />

    </div>
  );
}
