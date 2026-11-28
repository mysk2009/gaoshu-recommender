import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import { getLlm } from "../lib/store";
import Markdown from "../components/Markdown";
import Hint from "../components/Hint";
import DifficultyBar from "../components/DifficultyBar";
import AuthExpiredNotice from "../components/AuthExpiredNotice";

function Curve({ curve = [] }) {
  const width = 600;
  const height = 120;
  const pad = 6;
  const max = Math.max(1, ...curve.map((point) => point.n));
  const points = curve.map((point, index) => {
    const x = pad + (index * (width - pad * 2)) / Math.max(1, curve.length - 1);
    const y = height - pad - (point.n / max) * (height - pad * 2);
    return [x, y];
  });
  if (points.length === 0) return <div className="dim sm">还没有记录</div>;
  const line = points.map((point) => point.join(",")).join(" ");
  const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;
  const hasData = curve.some((point) => point.n > 0);

  return (
    <>
      <svg
        className="curve"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="近 30 天做题量"
      >
        {[0.25, 0.5, 0.75].map((part) => (
          <line
            key={part}
            className="curve-grid"
            x1={pad}
            x2={width - pad}
            y1={height * part}
            y2={height * part}
          />
        ))}
        {hasData && <polygon className="curve-area" points={area} />}
        {hasData && <polyline className="curve-path" points={line} />}
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between" }} className="dim xs">
        <span>{curve[0] && curve[0].date}</span>
        <span>最多一天 {max} 道</span>
        <span>{curve[curve.length - 1] && curve[curve.length - 1].date}</span>
      </div>
    </>
  );
}

export default function Profile() {
  const { user, authExpired } = useApp();
  const nav = useNavigate();
  const [profile, setProfile] = useState(null);
  const [profileFor, setProfileFor] = useState(null);
  const [error, setError] = useState("");
  const [summaryText, setSummaryText] = useState("");
  const [bookCounts, setBookCounts] = useState({ wrong: null, favorite: null });
  const [tick, setTick] = useState(0);
  const [topicsExpanded, setTopicsExpanded] = useState(false);
  const llm = getLlm();

  useEffect(() => {
    let alive = true;
    setProfile(null);
    setProfileFor(null);
    setError("");
    setSummaryText("");
    setTopicsExpanded(false);
    if (!user) return () => { alive = false; };

    api.profile(user.user_id)
      .then((data) => {
        if (!alive) return;
        setProfile(data);
        setProfileFor(user.user_id);
      })
      .catch((err) => {
        if (!alive) return;
        setProfile(null);
        setProfileFor(null);
        setError(err.message);
      });

    api.aiProfileText(user.user_id, llm.key, llm.base, llm.model)
      .then((result) => {
        if (alive) setSummaryText(result.text || "");
      })
      .catch(() => {
        if (alive) setSummaryText("");
      });

    return () => { alive = false; };
  }, [user, tick]);

  useEffect(() => {
    let alive = true;
    setBookCounts({ wrong: null, favorite: null });
    if (!user) return () => { alive = false; };

    api.wrongbook(user.user_id, 1, 1)
      .then((data) => {
        if (alive) setBookCounts((counts) => ({ ...counts, wrong: Number(data.total || 0) }));
      })
      .catch(() => {
        if (alive) setBookCounts((counts) => ({ ...counts, wrong: null }));
      });

    api.favorites(user.user_id, 1, 1)
      .then((data) => {
        if (alive) setBookCounts((counts) => ({ ...counts, favorite: Number(data.total || 0) }));
      })
      .catch(() => {
        if (alive) setBookCounts((counts) => ({ ...counts, favorite: null }));
      });

    return () => { alive = false; };
  }, [user]);

  const sortedTopics = useMemo(() => {
    return [...(profile?.topics || [])].sort((left, right) => {
      const byMastery = left.mastery - right.mastery;
      if (byMastery !== 0) return byMastery;
      return left.kp.localeCompare(right.kp, "zh-CN");
    });
  }, [profile]);
  const weakest = sortedTopics[0] || null;

  if (authExpired) {
    return <AuthExpiredNotice detail="这次登录已经过期，档案不会继续显示旧数据。" />;
  }

  if (!user) {
    return (
      <div className="container-narrow" style={{ textAlign: "center" }}>
        <div className="hero-band">
          <div className="label">档案</div>
          <h1 className="h1" style={{ marginTop: 8 }}>登录后才有档案</h1>
          <p className="lead" style={{ marginTop: 10 }}>
            档案按账号保存：换手机重新登录，记录仍在。只需要昵称和密码。
          </p>
        </div>
        <Link to="/login" className="btn btn-primary btn-lg" style={{ marginTop: 24 }}>
          登录 / 注册
        </Link>
      </div>
    );
  }

  if (error) {
    return (
      <div className="container-narrow">
        <div className="notice" style={{ borderLeftColor: "var(--bad)" }}>
          {error}
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginLeft: 10 }}
            onClick={() => { setError(""); setTick((value) => value + 1); }}
          >
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!profile || profileFor !== user.user_id) {
    return <div className="container-narrow"><div className="loading">正在算档案…</div></div>;
  }

  const halfLifeDays = Number.isInteger(profile.half_life_days) ? profile.half_life_days : 10;
  const countText = (value) => (
    Number.isInteger(value) ? value.toLocaleString("zh-CN") : "—"
  );
  const hasTopicToggle = sortedTopics.length > 5;
  const visibleTopics = topicsExpanded ? sortedTopics : sortedTopics.slice(0, 5);

  return (
    <div className="container-narrow profile-page">
      <div className="hero-band">
        <div className="label">我的档案</div>
        <h1 className="h1" style={{ marginTop: 6 }}>{user.nickname}</h1>
        <div className="dim xs" style={{ marginTop: 6 }}>
          掌握度会随时间衰减：{halfLifeDays} 天不练，掌握度回落到一半幅度。
        </div>
        <p className="lead" style={{ marginTop: 10, minHeight: 28 }}>
          {summaryText ? <Markdown text={summaryText} /> : "还没有画像文字。"}
        </p>
      </div>

      <div className="book-entry-row">
        <button
          type="button"
          className="book-entry"
          data-sound="open"
          onClick={() => nav("/books/wrong")}
        >
          <span className="book-entry-title">错题本</span>
          <span className="book-entry-count num">{countText(bookCounts.wrong)}</span>
          <span className="book-entry-desc">做错过的题都在这儿，订正后可移出</span>
        </button>
        <button
          type="button"
          className="book-entry"
          data-sound="open"
          onClick={() => nav("/books/favorite")}
        >
          <span className="book-entry-title">收藏本</span>
          <span className="book-entry-count num">{countText(bookCounts.favorite)}</span>
          <span className="book-entry-desc">题卡右上角 ☆ 收藏的题</span>
        </button>
      </div>

      <div className="rule" style={{ margin: "32px 0" }} />

      <div className="stat-row">
        <div>
          <div className="stat-value num">{profile.overall.done}</div>
          <div className="stat-label">累计做题</div>
        </div>
        <div>
          <div className="stat-value num">
            {profile.overall.correct_rate === null
              ? "—"
              : `${Math.round(profile.overall.correct_rate * 100)}%`}
          </div>
          <div className="stat-label">总正确率</div>
        </div>
        <div>
          <div className="stat-value" style={{ fontSize: 22 }}>
            {weakest ? weakest.kp : "—"}
          </div>
          <div className="stat-label">当前最弱</div>
        </div>
      </div>

      <div className="rule" style={{ margin: "32px 0" }} />

      <div className="side-title profile-topics-heading">
        <span className="profile-topics-heading-copy">
          <span style={{ display: "inline-flex", alignItems: "center" }}>各知识点掌握度<Hint label="掌握度衰减说明" text="按艾宾浩斯遗忘曲线折算：隔 t 天不练，掌握度剩 exp(−t/S)，其中 S = 半衰期 ÷ ln2。天数越小忘得越快；默认 10 天，可按自己的复习节奏改，改完立刻按新参数重算。" /></span>
          <span aria-hidden="true">·</span>
          <span className="xs dim">共 {sortedTopics.length} 个</span>
        </span>
        {hasTopicToggle && (
          <button
            type="button"
            className="btn btn-sm btn-quiet profile-topics-toggle"
            aria-expanded={topicsExpanded}
            aria-controls="profile-mastery-list"
            onClick={() => setTopicsExpanded((expanded) => !expanded)}
          >
            {topicsExpanded ? "收起 ▴" : `展开全部 ${sortedTopics.length} 个 ▾`}
          </button>
        )}
      </div>
      <div id="profile-mastery-list" style={{ marginTop: 8 }}>
        {visibleTopics.map((topic) => (
          <div className="mastery-row" key={topic.kp}>
            <span className="sm mastery-name" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {topic.kp}
              {weakest?.kp === topic.kp && <span className="tag" style={{ height: 18 }}>最弱</span>}
            </span>
            <span className="mastery-track">
              <span
                className={`mastery-fill ${weakest?.kp === topic.kp ? "weak" : ""}`}
                style={{ width: `${Math.round(topic.mastery * 100)}%` }}
              />
            </span>
            <span className="sm num dim mastery-value">
              掌握度 {topic.mastery.toFixed(2)}
            </span>
            <span className="mastery-meta">
              半衰期 {topic.half_life_days} 天 · 7 天后约 {topic.mastery_7d.toFixed(2)} · {
                topic.mastery_last_days === null
                  ? "还没做过"
                  : `上次练习 ${topic.mastery_last_days} 天前`
              }
            </span>
          </div>
        ))}
        {sortedTopics.length === 0 && (
          <div className="dim sm">还没有掌握度：做一套诊断卷就有了。</div>
        )}
      </div>

      <div className="rule" style={{ margin: "32px 0" }} />

      <div className="side-title">各难度正确率</div>
      <div style={{ marginTop: 8 }}>
        {[0, 1, 2, 3, 4, 5].map((level) => {
          const row = (profile.by_level || []).find((item) => item.level === level);
          return (
            <div className="mastery-row" key={level}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <DifficultyBar level={level} />
              </span>
              <span className="mastery-track">
                <span
                  className="mastery-fill"
                  style={{
                    width: `${row && row.correct_rate !== null ? Math.round(row.correct_rate * 100) : 0}%`,
                  }}
                />
              </span>
              <span className="sm num dim" style={{ textAlign: "right" }}>
                {row && row.correct_rate !== null ? `${Math.round(row.correct_rate * 100)}%` : "—"}
              </span>
            </div>
          );
        })}
      </div>

      <div className="rule" style={{ margin: "32px 0" }} />

      <div className="side-title">近 30 天做题量</div>
      <Curve curve={profile.curve} />
    </div>
  );
}
