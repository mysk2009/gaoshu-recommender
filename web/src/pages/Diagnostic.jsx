import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import Formula from "../components/Formula";
import DifficultyBar from "../components/DifficultyBar";
import QuestionImages from "../components/QuestionImages";

/** 诊断卷：12 道摸底，交卷后产出初始掌握度。 */
export default function Diagnostic() {
  const { user, toast } = useApp();
  const nav = useNavigate();
  const [items, setItems] = useState(null);
  const [shortfall, setShortfall] = useState(false);
  const [answers, setAnswers] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(null);
  const [shown, setShown] = useState({});
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setErr("");
    api.diagnostic(user ? user.user_id : undefined)
      .then((d) => { setItems(d.items || []); setShortfall(!!d.shortfall); })
      .catch((e) => setErr(e.message));
  }, [user, tick]);

  const setAns = (qid, v) => setAnswers((a) => ({ ...a, [qid]: v }));

  const submit = async () => {
    if (!user) { toast("诊断结果要写进档案，先登录一下"); return; }
    if (!items) return;
    setBusy(true); setErr("");
    try {
      const payload = items
        .filter((q) => answers[q.id])
        .map((q) => ({ question_id: q.id, result: answers[q.id] }));
      if (payload.length === 0) { toast("至少答一题再交卷"); setBusy(false); return; }
      const r = await api.submitDiagnostic(user.user_id, payload);
      setDone(r.topics || []);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  if (err) {
    return (
      <div className="container-narrow">
        <div className="notice" style={{ borderLeftColor: "var(--bad)" }}>
          {err}
          <button type="button" className="btn btn-sm" style={{ marginLeft: 10 }} onClick={() => { setErr(""); setTick((n) => n + 1); }}>
            重试
          </button>
        </div>
      </div>
    );
  }
  if (!items) return <div className="container-narrow"><div className="loading">正在出卷…</div></div>;

  if (done) {
    const sorted = [...done].sort((a, b) => a.mastery - b.mastery);
    return (
      <div className="container-narrow">
        <div className="label">诊断完成</div>
        <h1 className="h1" style={{ marginTop: 8 }}>这是你的起点</h1>
        <p className="lead" style={{ marginTop: 10 }}>系统按这张表排后面的练习单；越靠前的越是缺口。</p>
        <div className="rule" style={{ margin: "32px 0" }} />
        {sorted.map((t) => (
          <div className="mastery-row" key={t.kp}>
            <span className="sm" style={{ color: "var(--ink-2)" }}>{t.kp}</span>
            <span className="mastery-track">
              <span className="mastery-fill" style={{ width: `${Math.round(t.mastery * 100)}%` }} />
            </span>
            <span className="sm num dim">{t.mastery.toFixed(2)}</span>
          </div>
        ))}
        <div style={{ display: "flex", gap: 10, marginTop: 32 }}>
          <button type="button" className="btn btn-primary" onClick={() => nav("/practice/start")}>去练第一单</button>
          <Link className="btn btn-quiet" to="/me">看档案</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container-narrow">
      <div className="label">诊断卷</div>
      <h1 className="h1" style={{ marginTop: 6 }}>{items.length} 道摸底</h1>
      <p className="lead" style={{ marginTop: 10 }}>
        覆盖尽量多的知识点，难度 L1–L3。自己对答案，做对了点「对」，其余算错。
        {shortfall && " 题库还不够 12 道，先按现有的出。"}
      </p>
      {!user && (
        <div className="notice" style={{ marginTop: 16 }}>
          未登录时只能看题，交卷不会写档案。<Link to="/login" style={{ color: "var(--accent)" }}>登录</Link>
        </div>
      )}
      <div className="rule" style={{ margin: "32px 0" }} />

      {items.map((q, i) => (
        <div key={q.id} style={{ paddingBottom: 24, marginBottom: 24, borderBottom: "1px solid var(--line)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
            <span className="dim xs num">{String(i + 1).padStart(2, "0")}</span>
            <DifficultyBar level={q.level} />
            {q.kp_main && <span className="tag">{q.kp_main}</span>}
          </div>
          <div style={{ fontSize: "var(--md)", lineHeight: 1.9, overflowX: "auto" }}>
            <Formula text={q.stem} block />
          </div>
          <QuestionImages images={q.images} />
          <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className={`chip ${answers[q.id] === "right" ? "on" : ""}`}
              onClick={() => setAns(q.id, "right")}>这题做对了</button>
            <button type="button" className={`chip ${answers[q.id] === "wrong" ? "on" : ""}`}
              onClick={() => setAns(q.id, "wrong")}>没做出来</button>
            <button type="button" className="chip"
              onClick={() => setShown((s2) => ({ ...s2, [q.id]: !s2[q.id] }))}>
              {shown[q.id] ? "收起答案" : "看答案"}
            </button>
          </div>
          {shown[q.id] && (
            <div className="sm" style={{ marginTop: 8, color: "var(--ink-2)" }}>
              答案：<span className="serif"><Formula text={q.answer} /></span>
            </div>
          )}
        </div>
      ))}

      <div style={{ display: "flex", gap: 10 }}>
        <button type="button" className="btn btn-primary btn-lg" onClick={submit} disabled={busy}>
          {busy ? "正在算…" : "交卷，生成初始掌握度"}
        </button>
        <Link className="btn btn-lg btn-quiet" to="/practice/start">跳过</Link>
      </div>
    </div>
  );
}
