import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import {
  getPractice, setPractice, getLlm, getAdminToken, subscribeAdmin,
  getStudentQbankSettings, setQbankLastUpdateAt,
  hasQbankPromptedSet, addQbankPromptedSet,
} from "../lib/store";
import { submitToTeacher } from "../lib/qbankSubmit";
import Formula from "../components/Formula";
import Solution from "../components/Solution";
import AiPanel from "../components/AiPanel";
import DifficultyBar from "../components/DifficultyBar";
import ExportDialog from "../components/ExportDialog";
import AuthExpiredNotice from "../components/AuthExpiredNotice";
import QuestionImages from "../components/QuestionImages";
import FavoriteButton from "../components/FavoriteButton";
import Modal from "../components/Modal";
import { formatSource } from "../lib/source";
import { isOptionSelected, normalizeOptions, optionLetter } from "../lib/options";
import { playForTarget } from "../lib/sound";

const SIZES = [8, 10, 15, 20, 30];
const ERRORS = ["不会", "算错", "看错题", "没时间"];
const TYPE_LABEL = { single: "选择题", blank: "填空题", calc: "计算题", proof: "证明题" };
const PRACTICE_CLOCK_KEY = "gs_practice_clock";
const IDLE_PAUSE_MS = 2 * 60 * 1000;
const formatReason = (value) => {
  const chars = Array.from(String(value || ""));
  return chars.length > 24 ? `${chars.slice(0, 24).join("")}…` : chars.join("");
};
const practiceSetId = (ids) => (Array.isArray(ids) ? ids.map(String).join("|") : "");

const readPracticeClock = (key, questionId) => {
  try {
    const saved = JSON.parse(localStorage.getItem(PRACTICE_CLOCK_KEY) || "null");
    if (!saved || saved.key !== key) return { practiceMs: 0, questionMs: 0 };
    return {
      practiceMs: Math.max(0, Number(saved.activeMs) || 0),
      questionMs: saved.questionId === questionId
        ? Math.max(0, Number(saved.questionMs) || 0)
        : 0,
    };
  } catch (e) {
    return { practiceMs: 0, questionMs: 0 };
  }
};

const livePracticeClock = (clock, now = Date.now()) => {
  const stopAt = Math.min(now, clock.lastActivityAt + IDLE_PAUSE_MS);
  const elapsedSince = (startedAt) => (
    startedAt == null ? 0 : Math.max(0, stopAt - startedAt)
  );
  return {
    practiceMs: clock.practiceMs + elapsedSince(clock.practiceSince),
    questionMs: clock.questionMs + elapsedSince(clock.questionSince),
  };
};

const persistPracticeClock = (clock, snapshot) => {
  if (!clock.practiceKey) return;
  try {
    localStorage.setItem(PRACTICE_CLOCK_KEY, JSON.stringify({
      key: clock.practiceKey,
      activeMs: Math.round(snapshot.practiceMs),
      questionId: clock.questionId,
      questionMs: Math.round(snapshot.questionMs),
    }));
  } catch (e) { /* 忽略本地存储异常 */ }
};

const norm = (s) => String(s || "").replace(/[\s$，。；：、,.;:!?（）()【】\[\]]/g, "").toLowerCase();
const matchesSingleAnswer = (q, selectedIndex) =>
  norm(optionLetter(selectedIndex)) === norm(q.answer);
const matchesTextAnswer = (q, value) => norm(value) === norm(q.answer);

function Setup() {
  const { user, authExpired, toast } = useApp();
  const nav = useNavigate();
  const [n, setN] = useState(8);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [errExpired, setErrExpired] = useState(false);
  const saved = getPractice();
  const llm = getLlm();

  const start = async () => {
    setBusy(true); setErr(""); setErrExpired(false);
    const notices = [];
    try {
      const r = await api.recommend(user ? user.user_id : undefined, n);
      let ids = (r.practice || []).map((x) => x.id);
      let why = {};
      (r.practice || []).forEach((item) => {
        if (item.reason) why[item.id] = item.reason;
      });
      if (ids.length === 0) {
        setErr("当前没有可推荐的题：题库可能为空、题目都已折叠或已下架");
        return;
      }
      if (r.shortfall) notices.push(`题库当前只有 ${r.available} 道可练，先按这些出。`);

      if (llm.key && r.candidates && r.candidates.length) {
        try {
          let summary = {};
          if (user) {
            try { const p = await api.profile(user.user_id); summary = p.summary || {}; } catch (e) { summary = {}; }
          }
          // 让 AI 挑满你要的道数（原来硬编码上限 8，导致「AI 挑 8 道 + 规则补 22 道」）
          const aiWant = Math.max(1, Math.min(n, 30));
          const ai = await api.aiRecommend(r.candidates, summary, aiWant, llm.key, llm.base, llm.model);
          if (!ai.fallback && (ai.picked || []).length) {
            const pickedIds = ai.picked.map((x) => x.id);
            ids = [...pickedIds, ...ids.filter((i) => !pickedIds.includes(i))].slice(0, n);
            ai.picked.forEach((x) => { why[x.id] = x.why; });
            const fill = Math.max(0, ids.length - pickedIds.length);
            notices.push(fill === 0
              ? `AI 按你的薄弱点挑满了 ${pickedIds.length} 道，每道都写了理由。`
              : `AI 挑了 ${pickedIds.length} 道，其余 ${fill} 道按掌握度补齐。`);
            if (user && Object.keys(why).length) {
              try {
                await api.savePracticeReasons(user.user_id,
                  Object.entries(why).map(([question_id, reason]) => ({ question_id, why: reason })));
              } catch (e) { /* 理由落库失败不阻断练习 */ }
            }
          } else {
            notices.push("AI 精选没成功，已退回规则排序。" + (ai.message ? ` ${ai.message}` : ""));
          }
        } catch (e) {
          notices.push("AI 精选没成功，已退回规则排序。");
        }
      }
      setPractice({ ids, index: 0, source: "系统练习单", why, notices });
      nav(`/practice/${ids[0]}`);
    } catch (e) {
      setErr(e.message);
      setErrExpired(api.isAuthExpired(e));
    } finally { setBusy(false); }
  };

  return (
    <div className="container-narrow practice-page">
      <div className="hero-band">
        <div className="label">练习</div>
        <h1 className="h1" style={{ marginTop: 6 }}>今天练几道</h1>
        <p className="lead" style={{ marginTop: 10 }}>
          题数你自己定。系统会先补你掌握度低的点，再按难度窗口挑；不够就按库里现有的给你，不会凑重复题。
        </p>
      </div>

      <div className="rule" style={{ margin: "40px 0 32px" }} />

      <div className="side-title">题数</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {SIZES.map((s) => (
          <button key={s} type="button" className={`chip ${n === s ? "on" : ""}`}
            style={{ padding: "0 16px" }} onClick={() => setN(s)}>
            {s} 道
          </button>
        ))}
      </div>

      {saved && saved.ids && saved.ids.length > 0 && (
        <div className="notice" style={{ marginTop: 32, display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          {saved.done ? (
            <>
              <span>上次的练习单已经做完了（{saved.ids.length} 道 · {saved.source || "练习单"}）</span>
              <button type="button" className="btn btn-sm btn-quiet"
                onClick={() => { setPractice({ ...saved, index: 0, done: false }); nav(`/practice/${saved.ids[0]}`); }}>
                再做一遍
              </button>
            </>
          ) : (
            <>
              <span>上次的练习单还没做完（{saved.ids.length} 道 · 第 {(saved.index || 0) + 1} 道 · {saved.source || "练习单"}）</span>
              <button type="button" className="btn btn-sm btn-quiet"
                onClick={() => nav(`/practice/${saved.ids[Math.min(saved.index || 0, saved.ids.length - 1)]}`)}>
                接着做
              </button>
            </>
          )}
        </div>
      )}

      {err && (
        <div className="notice" style={{ marginTop: 24, borderLeftColor: "var(--bad)" }}>
          {err}
          {(errExpired || authExpired) ? (
            <Link to="/login" className="btn btn-sm" style={{ marginLeft: 10 }}>去登录</Link>
          ) : (
            <button type="button" className="btn btn-sm" style={{ marginLeft: 10 }} onClick={start}>重试</button>
          )}
        </div>
      )}
      {!user && (
        <div className="notice" style={{ marginTop: 24 }}>
          还没登录：能做题、能看解析，但作答不会记进档案。<Link to="/login" style={{ color: "var(--accent)" }}>登录或注册</Link>
        </div>
      )}

      <div style={{ display: "flex", gap: 10, marginTop: 40, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary btn-lg mobile-row-action" onClick={start} disabled={busy}>
          {busy ? "正在排…" : `开始 ${n} 道`}
        </button>
        <Link className="btn btn-lg" to="/bank">回题库自己勾</Link>
        <Link className="btn btn-lg btn-quiet" to="/diagnostic">先做诊断卷（12 道）</Link>
      </div>
    </div>
  );
}

function Question({ id }) {
  const { user, authExpired, toast } = useApp();
  const nav = useNavigate();
  const location = useLocation();
  // 从题库点进来时，退出应该回题库，不是回练习单
  const fromBank = location.state?.from === "bank";
  const [q, setQ] = useState(null);
  const [err, setErr] = useState("");
  const [errExpired, setErrExpired] = useState(false);
  const [phase, setPhase] = useState("answer"); // answer | judged
  const [selIndex, setSelIndex] = useState(null);
  const [input, setInput] = useState("");
  const [sawSolution, setSawSolution] = useState(false);
  const [result, setResult] = useState("");
  const [errorType, setErrorType] = useState("");
  const [needError, setNeedError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [decided, setDecided] = useState(false);
  const [saveErr, setSaveErr] = useState("");
  const [saveExpired, setSaveExpired] = useState(false);
  const [autoVerdict, setAutoVerdict] = useState("");
  const [adminToken, setAdminTokenState] = useState(getAdminToken());
  const [editorBusy, setEditorBusy] = useState(false);
  const [qbankPrompt, setQbankPrompt] = useState(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [qbankSubmitting, setQbankSubmitting] = useState(false);
  const clockRef = useRef({
    practiceKey: "",
    questionId: "",
    practiceMs: 0,
    questionMs: 0,
    practiceSince: null,
    questionSince: null,
    lastActivityAt: Date.now(),
    status: "paused",
  });
  const attemptSecondsRef = useRef(0);
  const attemptRef = useRef(null);      // 待提交的意图（失败重试用，别把“做对了”重试成“做错了”）
  const attemptIdRef = useRef(null);    // 落库后的 attempt id，用于补记 viewed_solution
  const viewedSent = useRef(false);
  const decidedRef = useRef(false);
  const writtenRef = useRef(false);
  const isEditor = !!adminToken || user?.role === "teacher";

  useEffect(() => subscribeAdmin(() => setAdminTokenState(getAdminToken())), []);

  const session = useMemo(() => {
    const s = getPractice();
    if (s && s.ids && s.ids.includes(id)) return s;
    return { ids: [id], index: 0, source: "单题" };
  }, [id]);

  const idx = Math.max(0, session.ids.indexOf(id));
  const total = session.ids.length;

  const reqSeq = useRef(0);

  const load = useCallback(() => {
    const mySeq = ++reqSeq.current;
    setErr(""); setErrExpired(false);
    setQ(null);
    setPhase("answer"); setSelIndex(null); setInput(""); setSawSolution(false);
    setResult(""); setErrorType(""); setNeedError(false); setDecided(false);
    setSaveErr(""); setAutoVerdict("");
    setQbankPrompt(null); setQbankSubmitting(false);
    attemptRef.current = null; attemptIdRef.current = null; viewedSent.current = false;
    decidedRef.current = false;
    writtenRef.current = false;
    api.question(id, api.editorHeaders(adminToken, user?.token))
      .then((data) => { if (mySeq === reqSeq.current) setQ(data); })
      .catch((e) => {
        if (mySeq === reqSeq.current) {
          setErr(e.message);
          setErrExpired(api.isAuthExpired(e));
        }
      });
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const editorHeaders = () => api.editorHeaders(adminToken, user?.token);

  const offlineThis = async () => {
    setEditorBusy(true);
    try {
      await api.offlineQuestion(q.id, editorHeaders());
      setQ((cur) => ({ ...cur, proof_state: "offline" }));
      toast("已下架：学生看不到，可在管理端恢复");
    } catch (e) {
      toast(e.message);
    } finally {
      setEditorBusy(false);
    }
  };

  const deleteThis = async () => {
    if (!window.confirm("删除后学生看不到，可在管理端恢复。确定删除本题吗？")) return;
    setEditorBusy(true);
    try {
      const r = await api.softDeleteQuestion(q.id, editorHeaders());
      setQ(r.question || { ...q, deleted_at: new Date().toISOString() });
      toast("已删除，可在管理端恢复");
    } catch (e) {
      toast(e.message);
    } finally {
      setEditorBusy(false);
    }
  };

  const undeleteThis = async () => {
    setEditorBusy(true);
    try {
      const r = await api.undeleteQuestion(q.id, editorHeaders());
      setQ(r.question || { ...q, deleted_at: null });
      toast("已恢复");
    } catch (e) {
      toast(e.message);
    } finally {
      setEditorBusy(false);
    }
  };

  useEffect(() => {
    const s = getPractice();
    if (s && id === s.ids?.[0] && (s.notices || []).length && !s.noticesSeen) {
      setPractice({ ...s, noticesSeen: true });
    }
  }, [id]);

  const playFeedback = (type, target) => playForTarget(target, type);

  const freezeAttemptClock = useCallback(() => {
    const clock = clockRef.current;
    const now = Date.now();
    const snapshot = livePracticeClock(clock, now);
    clock.practiceMs = snapshot.practiceMs;
    clock.questionMs = snapshot.questionMs;
    clock.practiceSince = null;
    clock.questionSince = null;
    clock.status = "submitted";
    attemptSecondsRef.current = Math.max(0, Math.round(snapshot.questionMs / 1000));
    setElapsedSec(Math.floor(snapshot.practiceMs / 1000));
    persistPracticeClock(clock, snapshot);
    return attemptSecondsRef.current;
  }, []);

  const submit = (event) => {
    if (!q) return;
    freezeAttemptClock();
    setPhase("judged");
    if (q.type === "single" || q.type === "blank") {
      const isAutoRight = q.type === "single"
        ? matchesSingleAnswer(q, selIndex)
        : matchesTextAnswer(q, input);
      setAutoVerdict(isAutoRight ? "right" : "wrong");
      playFeedback(isAutoRight ? "correct" : "wrong", event?.currentTarget);
      if (!isAutoRight) setNeedError(true);
      if (isAutoRight) {
        record("right", "none");
      }
    }
  };

  const persistAttempt = async (res, etype) => {
    if (!user) { setResult(res); setErrorType(etype); return; }
    attemptRef.current = { res, etype };
    setSaving(true); setSaveErr(""); setSaveExpired(false);
    try {
      const r = await api.submitAttempt({
        user_id: user.user_id,
        question_id: q.id,
        result: res,
        error_type: etype || "none",
        seconds: attemptSecondsRef.current,
        viewed_solution: sawSolution,
      });
      setResult(res); setErrorType(etype);
      if (r && r.attempt_id) attemptIdRef.current = r.attempt_id;
      setPractice({
        ...session,
        results: {
          ...(session.results || {}),
          [q.id]: res,
        },
      });
    } catch (e) {
      setSaveErr(e.message);
      setSaveExpired(api.isAuthExpired(e));
    } finally { setSaving(false); }
  };

  const record = (res, etype) => {
    if (writtenRef.current) return;
    writtenRef.current = true;
    decidedRef.current = true;
    setDecided(true);
    return persistAttempt(res, etype);
  };

  const pickRight = (event) => {
    if (decidedRef.current || result) return;
    playFeedback("correct", event.currentTarget);
    record("right", "none");
  };
  const pickWrong = (event) => {
    if (decidedRef.current || result) return;
    playFeedback("wrong", event.currentTarget);
    if (!errorType) {
      // 先锁死判定：点了「做错了」就不能再点「做对了」改判，只允许补选错因
      decidedRef.current = true;
      setDecided(true);
      setNeedError(true);
      return;
    }
    record("wrong", errorType);
  };
  const pickError = (error, event) => {
    if (writtenRef.current || result) return;
    setErrorType(error);
    playFeedback("chip", event.currentTarget);
    record("wrong", error);
  };

  const next = () => {
    const i = session.ids.indexOf(id);
    const latest = getPractice();
    const active = latest?.ids?.join("|") === session.ids.join("|") ? latest : session;
    if (i < session.ids.length - 1) {
      const nextId = session.ids[i + 1];
      setPractice({ ...active, index: i + 1, done: false });
      nav(`/practice/${nextId}`);
    } else {
      setPractice({ ...active, index: i, done: true });
      try {
        localStorage.setItem("gs_practice_last_duration", String(elapsedSec));
      } catch (e) { /* 忽略 */ }
      nav("/practice/__done");
    }
  };

  const practiceIdKey = (session?.ids || []).join("|");

  useEffect(() => {
    if (!practiceIdKey) return undefined;
    const clock = clockRef.current;
    const saved = readPracticeClock(practiceIdKey, id);
    const now = Date.now();
    const isVisible = document.visibilityState !== "hidden";
    clock.practiceKey = practiceIdKey;
    clock.questionId = id;
    clock.practiceMs = saved.practiceMs;
    clock.questionMs = saved.questionMs;
    clock.practiceSince = isVisible ? now : null;
    clock.questionSince = isVisible ? now : null;
    clock.lastActivityAt = now;
    clock.status = isVisible ? "running" : "hidden";
    attemptSecondsRef.current = 0;

    const publish = (snapshot = livePracticeClock(clock)) => {
      setElapsedSec(Math.max(0, Math.floor(snapshot.practiceMs / 1000)));
      persistPracticeClock(clock, snapshot);
    };

    const pause = (status, at = Date.now(), updateView = true) => {
      const snapshot = livePracticeClock(clock, at);
      clock.practiceMs = snapshot.practiceMs;
      clock.questionMs = snapshot.questionMs;
      clock.practiceSince = null;
      clock.questionSince = null;
      clock.lastActivityAt = at;
      clock.status = status;
      persistPracticeClock(clock, snapshot);
      if (updateView) setElapsedSec(Math.max(0, Math.floor(snapshot.practiceMs / 1000)));
    };

    const resume = (at = Date.now()) => {
      if (clock.status === "submitted" || document.visibilityState === "hidden") return;
      if (clock.status === "running") {
        clock.lastActivityAt = at;
        return;
      }
      clock.practiceSince = at;
      clock.questionSince = at;
      clock.lastActivityAt = at;
      clock.status = "running";
      publish(livePracticeClock(clock, at));
    };

    const markActivity = () => {
      if (clock.status === "submitted" || document.visibilityState === "hidden") return;
      const activityAt = Date.now();
      const idleAt = clock.lastActivityAt + IDLE_PAUSE_MS;
      if (clock.status === "running" && activityAt >= idleAt) {
        pause("idle", idleAt);
      }
      resume(activityAt);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") pause("hidden");
      else resume();
    };
    const onBlur = () => pause("hidden");
    const onFocus = () => {
      markActivity();
    };
    const onPageHide = () => pause("hidden");
    const activityEvents = ["pointermove", "pointerdown", "keydown", "input", "wheel", "touchstart", "scroll"];

    const tick = () => {
      const tickAt = Date.now();
      if (clock.status === "running" && tickAt - clock.lastActivityAt >= IDLE_PAUSE_MS) {
        pause("idle", clock.lastActivityAt + IDLE_PAUSE_MS);
      } else if (clock.status === "running") {
        publish(livePracticeClock(clock, tickAt));
      }
    };

    publish(livePracticeClock(clock, now));
    activityEvents.forEach((name) => window.addEventListener(name, markActivity, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      clearInterval(timer);
      activityEvents.forEach((name) => window.removeEventListener(name, markActivity, { capture: true }));
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
      pause("hidden", Date.now(), false);
    };
  }, [practiceIdKey, id]);

  useEffect(() => {
    if (!result || !user || user.role !== "student" || !q?.id || total < 2 || idx !== total - 1) return;
    const config = getStudentQbankSettings();
    if (!config.configured) return;
    const setId = practiceSetId(session.ids);
    if (!setId || hasQbankPromptedSet(setId)) return;
    addQbankPromptedSet(setId);
    const results = { ...(session.results || {}), [q.id]: result };
    const right = Object.values(results).filter((value) => value === "right").length;
    setQbankPrompt({
      total,
      right,
      wrong: Math.max(0, total - right),
    });
  }, [result, user, q?.id, total, idx, session.ids, session.results]);

  const submitPracticeQbank = async () => {
    if (!user || !qbankPrompt || qbankSubmitting) return;
    const config = getStudentQbankSettings();
    if (!config.configured) {
      setQbankPrompt(null);
      return;
    }
    setQbankSubmitting(true);
    try {
      const res = await submitToTeacher({ user });
      toast(res.message);
      if (res.ok && res.result.update?.ok && Number(res.result.update.updated) > 0) {
        setQbankLastUpdateAt(res.result.update.updatedAt);
      }
      setQbankPrompt(null);
    } finally {
      setQbankSubmitting(false);
    }
  };

  if (err) {
    if (errExpired || authExpired) {
      return <AuthExpiredNotice detail="本次作答没有写入档案，请重新登录后再试。" />;
    }
    return (
      <div className="container-narrow practice-page">
        <div className="notice" style={{ borderLeftColor: "var(--bad)" }}>{err}</div>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <button type="button" className="btn" onClick={load}>重试</button>
          <Link className="btn btn-quiet" to="/bank">回题库</Link>
        </div>
      </div>
    );
  }
  if (!q) return <div className="container-narrow practice-page"><div className="loading">正在取题…</div></div>;
  const options = normalizeOptions(q.options);
  const answerLocked = saving || decided || !!result;

  return (
    <div className="container-narrow practice-page">
      <div className="practice-head">
        <Link to={fromBank ? "/" : "/practice/start"} className="btn btn-sm btn-quiet">退出</Link>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${((idx + 1) / total) * 100}%` }} />
        </div>
        <span className="dim sm num">
          {idx + 1} / {total}
          <span style={{ marginLeft: 10 }}>
            用时 {String(Math.floor(elapsedSec / 60)).padStart(2, "0")}:{String(elapsedSec % 60).padStart(2, "0")}
          </span>
        </span>
      </div>

      {q.deleted_at && (
        <div className="notice" style={{ marginBottom: 16, borderLeftColor: "var(--bad)" }}>
          本题已删除，学生端不可见。可在上方一键恢复。
        </div>
      )}

      {idx === 0 && !session.noticesSeen && (session.notices || []).map((notice, i) => (
        <div key={i} className="notice" style={{ marginBottom: 12 }}>{notice}</div>
      ))}

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <span className="tag">{TYPE_LABEL[q.type] || "计算题"}</span>
        <DifficultyBar level={q.level} />
        {q.kp_main && <span className="tag">{q.kp_main}</span>}
        {q.source && <span className="dim xs">{formatSource(q.source)}</span>}
        {isEditor && !q.deleted_at && (
          <div style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
            <button type="button" className="btn btn-sm btn-quiet"
              disabled={editorBusy || q.proof_state === "offline"}
              onClick={offlineThis}>
              下架
            </button>
            <button type="button" className="btn btn-sm btn-bad"
              disabled={editorBusy} onClick={deleteThis}>
              删除本题
            </button>
          </div>
        )}
        {isEditor && q.deleted_at && (
          <button type="button" className="btn btn-sm" style={{ marginLeft: "auto" }}
            disabled={editorBusy} onClick={undeleteThis}>
            恢复本题
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm btn-quiet"
          style={{ marginLeft: "auto", fontSize: 11, padding: "0 6px" }}
          onClick={async () => {
            if (!user) { toast("请先登录，再反馈知识点"); return; }
            try {
              await api.reportKp(q.id, user.user_id, "学生反馈：这题的知识点好像不对");
              toast("已反馈，会有人复核这道题的归类");
            } catch (e) { toast(e.message); }
          }}
        >
          知识点有误？
        </button>
      </div>

      {session.why && session.why[q.id] && (
        <div className="notice" style={{ marginBottom: 16, borderLeftColor: "var(--accent)" }}>
          推这道：{formatReason(session.why[q.id])}
        </div>
      )}

      <div className="stem-block" style={{ overflowX: "auto", minWidth: 0 }}>
        <Formula text={q.stem} block />
      </div>
      <QuestionImages images={q.images} />

      {phase === "answer" && (
        <>
          {q.type === "single" && options.length > 0 ? (
            <div className="options">
              {options.map((o, i) => (
                <button key={i} type="button"
                  className={`option ${isOptionSelected(selIndex, i) ? "on" : ""}`}
                  onClick={() => setSelIndex(i)}>
                  <em>{"ABCD"[i] || i + 1}</em>
                  <span style={{ flex: 1, minWidth: 0 }}><Formula text={o} /></span>
                </button>
              ))}
            </div>
          ) : (
            <div className="answer-area">
              <label className="label" htmlFor="ans">
                {q.type === "blank" ? "写你的答案（自动判分）" : "写你的答案（对完答案自己判定）"}
              </label>
              <textarea
                id="ans" className="textarea" style={{ marginTop: 8 }}
                placeholder="写出思路或最终结果都可以…"
                value={input} onChange={(e) => setInput(e.target.value)}
              />
            </div>
          )}
          <button type="button" className="btn btn-primary btn-lg mobile-row-action practice-submit-action" data-sound="feedback" onClick={submit}>对答案</button>
        </>
      )}

      {phase === "judged" && (
        <>
          <div className="answer-block">
            <div className="practice-answer-head">
              <div className="label">答案</div>
              <FavoriteButton questionId={q.id} initialFavorited={q.is_favorite} />
            </div>
            <Formula text={q.answer} />
          </div>

          <Solution
            steps={q.solution}
            onOpen={() => {
              setSawSolution(true);
              if (attemptIdRef.current && !viewedSent.current) {
                viewedSent.current = true;
                api.markViewed(attemptIdRef.current, user ? user.user_id : undefined).catch(() => {});
              }
            }}
          />

          {autoVerdict === "right" && (
            <div className="notice notice-accent" style={{ marginTop: 16 }}>
              自动判定：答案与参考答案一致，已记为「做对了」。
            </div>
          )}

          {autoVerdict === "wrong" && !result && (
            <div style={{ marginTop: 24 }}>
              <div className="notice" style={{ borderLeftColor: "var(--bad)" }}>
                自动判定：答案与参考答案不一致。请选一个错因后记录。
              </div>
              <div className="side-title" style={{ marginTop: 16 }}>错在哪（选一个才能继续）</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {ERRORS.map((k) => (
                  <button key={k} type="button" className={`chip ${errorType === k ? "on" : ""}`}
                    data-sound="feedback" data-feedback-type="chip"
                    disabled={saving || !!result} aria-disabled={saving || !!result}
                    onClick={(event) => pickError(k, event)}>
                    {k}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!autoVerdict && (
            <div style={{ marginTop: 24 }}>
              <div className="side-title">你做得怎么样</div>
              {!answerLocked && (
                <div className="verdict">
                  <button type="button" className="btn btn-ok" data-sound="feedback"
                    data-feedback-type="correct" onClick={pickRight}>做对了</button>
                  <button type="button" className="btn btn-bad" data-sound="feedback"
                    data-feedback-type="wrong" onClick={pickWrong}>做错了</button>
                </div>
              )}
              {answerLocked && !result && (
                <div className="notice notice-accent">
                  {needError
                    ? "已判定：做错了，请选择错因后记录。"
                    : (saving ? "已判定：做对了，正在记录…" : "已判定：做对了。")}
                </div>
              )}
              {needError && !result && (
                <div style={{ marginTop: 16 }}>
                  <div className="side-title">错在哪（选一个才能继续）</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {ERRORS.map((k) => (
                      <button key={k} type="button" className={`chip ${errorType === k ? "on" : ""}`}
                        data-sound="feedback" data-feedback-type="chip"
                        disabled={saving || !!result} aria-disabled={saving || !!result}
                        onClick={(event) => pickError(k, event)}>
                        {k}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {saveErr && (
            <div className="notice" style={{ marginTop: 16, borderLeftColor: "var(--bad)" }}>
              记录没写进档案（{saveErr}）。
              {(saveExpired || authExpired) ? (
                <Link to="/login" className="btn btn-sm" style={{ marginLeft: 8 }}>去登录</Link>
              ) : (
                <button type="button" className="btn btn-sm" style={{ marginLeft: 8 }} onClick={() => { const p = attemptRef.current || { res: "wrong", etype: "none" }; persistAttempt(p.res, p.etype); }}>重试</button>
              )}
            </div>
          )}

          {result && (
            <div className="notice notice-accent" style={{ marginTop: 20 }}>
              已记录：{result === "right" ? "做对了" : `做错了 · ${errorType || "未选错因"}`}
              {!user && "（未登录，未写入档案）"}
            </div>
          )}

          {/* AI 面板：做对了立刻出现；做错了必须先选错因，选完才出现 */}
          {(result === "right" || (result === "wrong" && !!errorType)) && <AiPanel questionId={q.id} />}

          <div style={{ display: "flex", gap: 10, marginTop: 32, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary btn-lg" onClick={next}
              disabled={saving || !result}>
              {idx + 1 < total ? "下一题" : "完成"}
            </button>
            <button type="button" className="btn btn-lg btn-quiet"
              disabled={saving}
              onClick={() => {
                if (window.confirm("跳过本题？本题不会写入档案。")) next();
              }}>
              跳过本题
            </button>
            {idx > 0 && (
              <button type="button" className="btn btn-lg btn-quiet"
                onClick={() => {
                  const p = session.ids[idx - 1];
                  const latest = getPractice();
                  const active = latest?.ids?.join("|") === session.ids.join("|") ? latest : session;
                  setPractice({ ...active, index: idx - 1, done: false });
                  nav(`/practice/${p}`);
                }}>
                上一题
              </button>
            )}
            <Link to="/bank" className="btn btn-lg btn-quiet">回题库</Link>
          </div>
        </>
      )}

      {qbankPrompt && (
        <Modal
          title="这套做完了"
          onClose={() => !qbankSubmitting && setQbankPrompt(null)}
          width={460}
        >
          <p className="sm" style={{ marginTop: 0 }}>
            {qbankPrompt.total} 道，对 {qbankPrompt.right} 道，错 {qbankPrompt.wrong} 道。
          </p>
          {elapsedSec > 0 && (
            <p className="sm">
              这一单用了 {formatDuration(elapsedSec)}
              {qbankPrompt.total > 1 && `，平均每题 ${formatDuration(Math.round(elapsedSec / qbankPrompt.total))}`}
              。
            </p>
          )}
          <p className="sm">还没交给老师，现在交吗？</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setQbankPrompt(null)}
              disabled={qbankSubmitting}
            >
              稍后再交
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={submitPracticeQbank}
              disabled={qbankSubmitting}
            >
              {qbankSubmitting ? "正在提交…" : "现在提交"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function formatDuration(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const secLeft = total % 60;
  if (h > 0) return `${h} 小时 ${m} 分`;
  if (m > 0) return `${m} 分 ${secLeft} 秒`;
  return `${secLeft} 秒`;
}

function Done() {
  const { user } = useApp();
  const s = getPractice();
  const nav = useNavigate();
  const [exporting, setExporting] = useState(false);
  const ids = (s && s.ids) || [];
  const llm = getLlm();
  let spentSec = 0;
  try {
    spentSec = Number(localStorage.getItem("gs_practice_last_duration") || 0) || 0;
  } catch (e) { /* 忽略 */ }
  const perQuestion = ids.length > 0 ? Math.round(spentSec / ids.length) : 0;

  return (
    <div className="container-narrow practice-page" style={{ textAlign: "center" }}>
      <div className="hero-band">
        <div className="label">完成</div>
        <h1 className="h1" style={{ marginTop: 8 }}>这一单做完了</h1>
        <p className="lead" style={{ marginTop: 10 }}>
          共 {ids.length} 道。去档案看看哪些知识点动了，或者把这一单导成 PDF 打出来重做。
        </p>
        {spentSec > 0 && (
          <p className="lead" style={{ marginTop: 6 }}>
            这一单用了 <strong className="num">{formatDuration(spentSec)}</strong>
            {ids.length > 1 && (
              <span className="dim"> · 平均每题 {formatDuration(perQuestion)}</span>
            )}
          </p>
        )}
      </div>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 32, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary btn-lg" onClick={() => nav("/me")}>看档案</button>
        <button type="button" className="btn btn-lg" onClick={() => setExporting(true)} disabled={ids.length === 0}>
          导出这一单 PDF
        </button>
        <button type="button" className="btn btn-lg btn-quiet" onClick={() => nav("/practice/start")}>再练一单</button>
      </div>
      {exporting && (
        <ExportDialog ids={ids} userId={user ? user.user_id : undefined}
          title="导出这一单" onClose={() => setExporting(false)} defaultMode="both" />
      )}
      {!llm.key && (
        <p className="dim xs" style={{ marginTop: 24 }}>
          想让 AI 讲错题，去 <Link to="/settings" style={{ color: "var(--accent)" }}>设置</Link> 填一个自己的 Key。
        </p>
      )}
    </div>
  );
}

export default function Practice() {
  const { id } = useParams();
  if (id === "start") return <Setup />;
  if (id === "__done") return <Done />;
  return <Question id={id} />;
}
