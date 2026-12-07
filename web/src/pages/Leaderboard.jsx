import React, { useEffect, useState } from "react";
import { useApp } from "../App";
import * as api from "../lib/api";
import { getStudentQbankSettings, getSyncDeviceUuid } from "../lib/store";
import { launchFeedback } from "../lib/feedback";
import "../styles/leaderboard.css";

function TrophyIcon({ size = 22 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 4h8v4.5a4 4 0 0 1-8 0V4Z" />
      <path d="M8 6H5.5A2.5 2.5 0 0 0 6 10.8L8.4 12" />
      <path d="M16 6h2.5A2.5 2.5 0 0 1 18 10.8L15.6 12" />
      <path d="M12 12.5V17" />
      <path d="M8.5 20h7" />
      <path d="M9.5 17h5v3h-5z" />
    </svg>
  );
}

function formatPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `${Math.round(number * 100)}%`;
}

function formatSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return `${number.toFixed(1)}s`;
}

function formatScore(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return number.toFixed(2);
}

function readIdentity() {
  let classCode = "";
  let deviceUuid = "";
  try {
    classCode = String(getStudentQbankSettings()?.classCode || "").trim().toUpperCase();
  } catch (error) {
    classCode = "";
  }
  try {
    deviceUuid = String(getSyncDeviceUuid() || "").trim();
  } catch (error) {
    deviceUuid = "";
  }
  return { classCode, deviceUuid };
}

function LoadingState({ showMe = true }) {
  return (
    <div className="lb-layout" aria-label="正在加载排行榜" aria-busy="true">
      <section className="lb-table-card lb-skeleton-card">
        <div className="lb-skeleton-head">
          <span className="lb-skeleton-block lb-skeleton-title" />
          <span className="lb-skeleton-block lb-skeleton-tag" />
        </div>
        <div className="lb-skeleton-table">
          {Array.from({ length: 5 }, (_, index) => (
            <div className="lb-skeleton-row" key={index}>
              <span className="lb-skeleton-block lb-skeleton-rank" />
              <span className="lb-skeleton-block lb-skeleton-name" />
              <span className="lb-skeleton-block" />
              <span className="lb-skeleton-block" />
              <span className="lb-skeleton-block" />
              <span className="lb-skeleton-block" />
              <span className="lb-skeleton-block" />
            </div>
          ))}
        </div>
      </section>
      {showMe && (
        <aside className="lb-me-card lb-me-skeleton" aria-hidden="true">
          <span className="lb-skeleton-block lb-skeleton-card-label" />
          <span className="lb-skeleton-block lb-skeleton-card-rank" />
          <span className="lb-skeleton-block lb-skeleton-card-line" />
          <span className="lb-skeleton-block lb-skeleton-card-line" />
          <span className="lb-skeleton-block lb-skeleton-card-line short" />
        </aside>
      )}
    </div>
  );
}

function MeCard({ me }) {
  return (
    <aside className="lb-me-card" aria-label="我的名次">
      <div className="lb-me-card-top">
        <span className="lb-me-label">我的名次</span>
        <span className="lb-me-ornament" aria-hidden="true">
          <TrophyIcon size={20} />
        </span>
      </div>
      {me ? (
        <>
          <div className="lb-me-rank">
            <span className="lb-me-rank-number">{me.rank ?? "—"}</span>
            <span className="lb-me-rank-unit">名</span>
          </div>
          <div className="lb-me-name" title={me.display_name || ""}>
            {me.display_name || "未命名同学"}
          </div>
          <dl className="lb-me-stats">
            <div>
              <dt>做题数</dt>
              <dd>{me.done_count ?? "—"}</dd>
            </div>
            <div>
              <dt>正确率</dt>
              <dd>{formatPercent(me.accuracy)}</dd>
            </div>
            <div>
              <dt>得分</dt>
              <dd>{formatScore(me.score)}</dd>
            </div>
          </dl>
        </>
      ) : (
        <div className="lb-me-empty">
          <span>还没有你的上榜记录</span>
          <small>完成练习并同步后，这里会显示名次。</small>
        </div>
      )}
    </aside>
  );
}

function EmptyState({ me }) {
  return (
    <div className="lb-layout">
      <section className="lb-empty-card">
        <span className="lb-empty-icon" aria-hidden="true">
          <TrophyIcon size={34} />
        </span>
        <h2>排行榜还没生成，明天来看</h2>
        <p>每日汇总完成后会在这里更新。</p>
      </section>
      <MeCard me={me} />
    </div>
  );
}

function ErrorState({ onRetry }) {
  return (
    <section className="lb-error-card" role="alert">
      <span className="lb-error-mark" aria-hidden="true">!</span>
      <div>
        <h2>排行榜暂时拿不到，稍后再试</h2>
        <p>云端可能正在冷启动，网络恢复后可以重新请求。</p>
      </div>
      <button type="button" className="btn" onClick={onRetry}>重试</button>
    </section>
  );
}

function LeaderboardTable({ items, me }) {
  const top = (items || []).slice(0, 10);
  const meInTop = Boolean(me) && top.some((item) => item.is_me
    || (item.rank != null && me.rank != null && Number(item.rank) === Number(me.rank)));
  return (
    <section className="lb-table-card">
      <div className="lb-table-wrap">
        <table className="lb-table">
          <colgroup>
            <col className="lb-col-rank" />
            <col className="lb-col-name" />
            <col className="lb-col-done" />
            <col className="lb-col-correct" />
            <col className="lb-col-accuracy" />
            <col className="lb-col-time" />
            <col className="lb-col-score" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">名次</th>
              <th scope="col">昵称</th>
              <th scope="col">做题数</th>
              <th scope="col">正确数</th>
              <th scope="col">正确率</th>
              <th scope="col">平均用时</th>
              <th scope="col">得分</th>
            </tr>
          </thead>
          <tbody>
            {top.map((item, index) => {
              const rank = Number(item.rank);
              const podium = rank >= 1 && rank <= 3 ? String(rank) : "";
              return (
                <tr
                  key={`${item.rank}-${item.display_name || "student"}-${index}`}
                  className={item.is_me ? "lb-row is-me" : "lb-row"}
                >
                  <td>
                    <span className="lb-rank-badge" data-rank={podium || undefined}>
                      {Number.isFinite(rank) ? rank : index + 1}
                    </span>
                  </td>
                  <td>
                    <div className="lb-name-cell">
                      <span className="lb-name" title={item.display_name || ""}>
                        {item.display_name || "未命名同学"}
                      </span>
                      {item.is_me && <span className="lb-me-chip">我</span>}
                    </div>
                  </td>
                  <td className="lb-number">{item.done_count ?? "—"}</td>
                  <td className="lb-number">{item.correct_count ?? "—"}</td>
                  <td className="lb-number">{formatPercent(item.accuracy)}</td>
                  <td className="lb-number">{formatSeconds(item.avg_seconds)}</td>
                  <td className="lb-number lb-score">{formatScore(item.score)}</td>
                </tr>
              );
            })}
          </tbody>
          {me && !meInTop && (
            <>
              <tr className="lb-gap-row" aria-hidden="true">
                <td colSpan={7}><span className="lb-gap-dots">···</span></td>
              </tr>
              <tr className={me.is_me ? "lb-row is-me" : "lb-row is-me"}>
                <td>
                  <span className="lb-rank-badge">{Number.isFinite(Number(me.rank)) ? me.rank : "—"}</span>
                </td>
                <td>
                  <div className="lb-name-cell">
                    <span className="lb-name" title={me.display_name || ""}>{me.display_name || "我"}</span>
                    <span className="lb-me-chip">我</span>
                  </div>
                </td>
                <td className="lb-number">{me.done_count ?? "—"}</td>
                <td className="lb-number">{me.correct_count ?? "—"}</td>
                <td className="lb-number">{formatPercent(me.accuracy)}</td>
                <td className="lb-number">{formatSeconds(me.avg_seconds)}</td>
                <td className="lb-number lb-score">{formatScore(me.score)}</td>
              </tr>
            </>
          )}
        </table>
      </div>
    </section>
  );
}

export default function Leaderboard() {
  const { user, toast } = useApp();
  const isTeacher = user && (user.role === "teacher" || user.role === "admin");
  const [identity] = useState(readIdentity);
  const classCode = identity.classCode;
  const [scope, setScope] = useState(classCode ? "class" : "global");
  const [rulesOpen, setRulesOpen] = useState(false);
  const [requestVersion, setRequestVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [requestMs, setRequestMs] = useState(null);
  const [feedbackVersion, setFeedbackVersion] = useState("");

  useEffect(() => {
    let active = true;
    const startedAt = performance.now();

    setLoading(true);
    setError("");
    setData(null);
    setRequestMs(null);

    api.leaderboard(20, user?.user_id, {
      scope,
      classCode,
      deviceUuid: identity.deviceUuid,
      address: api.DEFAULT_SYNC_ADDRESS,
    })
      .then((payload) => {
        if (!active) return;
        setData(payload && typeof payload === "object" ? payload : null);
        setRequestMs(Math.round(performance.now() - startedAt));
      })
      .catch((requestError) => {
        if (!active) return;
        setError(requestError?.message || "请求失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [classCode, identity.deviceUuid, requestVersion, scope, user?.user_id]);

  useEffect(() => {
    let active = true;
    api.appUpdateStatus()
      .then((status) => {
        if (!active) return;
        const version = String(status?.currentVersion || "").trim();
        setFeedbackVersion(version === "unknown" ? "" : version);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const items = Array.isArray(data?.items) ? data.items : [];
  const me = data?.me || items.find((item) => item.is_me) || null;
  const tableItems = isTeacher
    ? items.map((item) => ({ ...item, is_me: false }))
    : items;
  const empty = !loading && !error && (!data?.snapshot_date || items.length === 0);
  const scopeLabel = data?.scope === "class"
    ? `本班排行榜${data.class_code ? ` · ${data.class_code}` : ""}`
    : "全站排行榜";
  const loadingScope = scope === "class"
    ? `本班排行榜${classCode ? ` · ${classCode}` : ""}`
    : "全站排行榜";

  return (
    <div className="container leaderboard-page" data-request-ms={requestMs ?? ""}>
      <header className="lb-page-head">
        <div className="lb-title-copy">
          <span className="label">LEADERBOARD</span>
          <h1 className="h1">排行榜</h1>
          <p>累计排行 · 难题做对得分高 · 每次计算后更新</p>
        </div>
        <button
          type="button"
          className="btn lb-refresh"
          onClick={() => setRequestVersion((value) => value + 1)}
          disabled={loading}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 11a8 8 0 1 0-2.3 5.7" />
            <path d="M20 4v7h-7" />
          </svg>
          {loading ? "刷新中" : "刷新"}
        </button>
      </header>

      <div style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        marginTop: 22,
        marginBottom: 18,
        flexWrap: "wrap",
      }}>
        <button
          type="button"
          className={`chip ${scope === "global" ? "on" : ""}`}
          onClick={() => setScope("global")}
        >
          全站榜
        </button>
        <button
          type="button"
          className={`chip ${scope === "class" ? "on" : ""}`}
          onClick={() => setScope("class")}
          disabled={!classCode}
          title={classCode ? "" : "还没填班级口令"}
        >
          本班榜
        </button>
        <button
          type="button"
          aria-label="排名规则说明"
          aria-expanded={rulesOpen}
          onClick={() => setRulesOpen((value) => !value)}
          style={{
            width: 20,
            height: 20,
            borderRadius: "50%",
            border: "1px solid var(--line, rgba(0,0,0,.18))",
            background: "transparent",
            color: "var(--ink-3)",
            fontSize: 12,
            lineHeight: 1,
            cursor: "pointer",
            padding: 0,
            marginLeft: 4,
          }}
        >
          ?
        </button>
      </div>
      {rulesOpen && (
        <div className="notice" style={{ marginBottom: 18, lineHeight: 1.9 }}>
          <div><strong>怎么算分</strong></div>
          <div>一、答对的题按难度计分：L0 每题 1 分，每高一个难度多 0.25 分，L5 每题 2.25 分。</div>
          <div>二、做题面也算分：做过的每道题加 0.2 分。</div>
          <div>三、正确率越高，加分越多。</div>
          <div>四、分数相同时，平均用时越短排得越前。</div>
          <div>五、只有把作答<strong>提交给老师</strong>之后才会进榜；榜上只显示昵称，不显示学号。</div>
        </div>
      )}
      {!classCode && (
        <p style={{ margin: "8px 0 0", color: "var(--ink-3)", fontSize: "var(--xs)" }}>
          填了班级口令才能看本班榜
        </p>
      )}

      <div className="lb-scope-row">
        <span className="lb-scope-tag">
          <TrophyIcon size={16} />
          {loading ? loadingScope : scopeLabel}
        </span>
        {!loading && !error && data && (
          <span className="lb-scope-meta">
            统计至 {data.snapshot_date || "—"} · 共 {data.total_students ?? items.length} 人
          </span>
        )}
      </div>

      <div className="lb-content" aria-live="polite">
        {loading && <LoadingState showMe={!isTeacher} />}
        {!loading && error && <ErrorState onRetry={() => setRequestVersion((value) => value + 1)} />}
        {empty && <EmptyState me={isTeacher ? null : me} />}
        {!loading && !error && !empty && (
          <div className="lb-layout">
            <LeaderboardTable items={tableItems} me={isTeacher ? null : me} />
            {!isTeacher && <MeCard me={me} />}
          </div>
        )}
      </div>
      {!isTeacher && (
        <div style={{ display: "flex", justifyContent: "center", marginTop: 28 }}>
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={() => launchFeedback("student", {
              title: "排行榜使用建议",
              version: feedbackVersion,
              device: identity.deviceUuid.slice(0, 8),
              page: "排行榜",
            }, {
              onCopyFallback: () => toast("邮箱已复制"),
            })}
          >
            反馈建议
          </button>
        </div>
      )}
    </div>
  );
}
