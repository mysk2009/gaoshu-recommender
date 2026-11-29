import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import {
  getAdminToken, getStudentQbankSettings, getSyncSettings, setQbankLastUpdateAt,
  subscribeAdmin,
} from "../lib/store";
import { submitToTeacher } from "../lib/qbankSubmit";
import { navWithTransition } from "../lib/transition";
import Modal from "../components/Modal";

// 首页上的 4 个主入口。前三个所有人都有，第 4 个按身份换。
const PRIMARY_TILES = [
  {
    to: "/bank", icon: "📚", a: "#4E86C6", b: "#2B5B84",
    title: "题库", desc: "按章节、难度、出处、题型筛，勾几道排成练习单",
  },
  {
    to: "/practice/start", icon: "✏️", a: "#9B7BD4", b: "#7155B8",
    title: "练习单", desc: "按档案推荐出题，做完记用时、错因和掌握度",
  },
  {
    to: "/me", icon: "📈", a: "#4FB3C4", b: "#2C8B9E",
    title: "我的档案", desc: "掌握度、错题本、收藏本、练习记录",
  },
];

const TEACHER_TILE = {
  to: "/teacher", icon: "🎓", a: "#F0A24E", b: "#D07F27",
  title: "教师入口", desc: "班级、名单、讲评、学生反馈、发布到云端",
};

const STUDENT_TILE = {
  action: "submit", icon: "📤", a: "#5BC08A", b: "#2F9A63",
  title: "提交给老师", desc: "把做完的题和反馈交给老师；就在这里交，不换页",
};

const MORE_BUTTONS = [
  { to: "/books/wrong", icon: "🔁", label: "错题本" },
  { to: "/books/favorite", icon: "⭐", label: "收藏本" },
  { to: "/settings", icon: "⚙️", label: "设置" },
  { to: "/guide", icon: "❓", label: "使用说明" },
];

const SOFTWARE_BUSY_STATES = new Set([
  "checking",
  "downloading",
  "verifying",
  "backing_up",
  "replacing",
]);

const SOFTWARE_UPDATE_POLL_MS = 5000;

function softwareUpdateSummary(status) {
  if (!status) return "";
  const state = status.state || "idle";
  const version = status.availableVersion || "";
  if (state === "checking") return "";
  if (state === "available") return `软件：发现新版本 ${version}，正在更新…`;
  if (state === "downloading") return `软件：正在下载更新 ${Number(status.progress || 0)}%`;
  if (state === "verifying") return "软件：正在校验下载文件…";
  if (state === "backing_up") return "软件：正在备份当前版本…";
  if (state === "replacing") return "软件：正在替换应用文件…";
  if (state === "updated") return "软件：更新完成，请刷新页面";
  if (state === "failed_rolled_back") return "软件：更新失败，已自动回滚";
  if (state === "rollback_failed") return "软件：更新失败，需要查看日志";
  if (state === "failed") return "软件：检查或更新失败";
  if (state === "interrupted") return "软件：上次更新中断，可以重新检查";
  return "";
}

export default function Workbench() {
  const { user, toast } = useApp();
  const nav = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [submitNote, setSubmitNote] = useState("");
  const [topics, setTopics] = useState(null);
  const [error, setError] = useState("");
  const [myBankCount, setMyBankCount] = useState(0);
  const [adminActive, setAdminActive] = useState(() => Boolean(getAdminToken()));
  const [qbankChecking, setQbankChecking] = useState(false);
  const [qbankUpdating, setQbankUpdating] = useState(false);
  const [qbankUpdate, setQbankUpdate] = useState(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [qbankCheckText, setQbankCheckText] = useState("");
  const [softwareCheckStarted, setSoftwareCheckStarted] = useState(false);
  const [softwareStatus, setSoftwareStatus] = useState(null);
  const sync = getSyncSettings();

  useEffect(() => subscribeAdmin(() => setAdminActive(Boolean(getAdminToken()))), []);

  useEffect(() => {
    let alive = true;
    api
      .topics()
      .then((data) => { if (alive) setTopics(data); })
      .catch((err) => { if (alive) setError(err.message || "题库统计读取失败"); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    if (user?.role !== "student") {
      setMyBankCount(0);
      return () => { alive = false; };
    }
    api.mybankQuestions()
      .then((data) => {
        if (alive) setMyBankCount((data.items || []).length);
      })
      .catch(() => {
        if (alive) setMyBankCount(0);
      });
    return () => { alive = false; };
  }, [user?.user_id, user?.role]);

  // 卡片跟着光标轻微倾斜，鼠标离开复位。只写内联 transform，不碰任何数据。
  const tiltMove = (ev) => {
    const el = ev.currentTarget;
    const r = el.getBoundingClientRect();
    const px = (ev.clientX - r.left) / r.width - 0.5;
    const py = (ev.clientY - r.top) / r.height - 0.5;
    el.style.transform =
      `perspective(900px) rotateX(${(-py * 5).toFixed(2)}deg) rotateY(${(px * 7).toFixed(2)}deg) translateY(-3px)`;
    // 光斑跟着光标走，形成"表面被打光"的感觉
    el.style.setProperty("--lx", `${((px + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty("--ly", `${((py + 0.5) * 100).toFixed(1)}%`);
  };
  const tiltLeave = (ev) => { ev.currentTarget.style.transform = ""; };

  // 「提交给老师」就地完成：留在工作台，不跳题库页。
  const onTileClick = async (tile) => {
    if (tile.action !== "submit") {
      navWithTransition(nav, tile.to);
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setSubmitNote("正在交给老师…");
    const res = await submitToTeacher({ user });
    setSubmitting(false);
    setSubmitNote(res.message);
    toast(res.message);
  };

  const refreshHomeQbankData = async () => {
    const [nextTopics, nextMyBank] = await Promise.all([
      api.topics().catch(() => null),
      api.mybankQuestions().catch(() => null),
    ]);
    if (nextTopics) setTopics(nextTopics);
    if (nextMyBank) setMyBankCount((nextMyBank.items || []).length);
    return nextTopics;
  };

  useEffect(() => {
    let timer = 0;
    let alive = true;
    if (!softwareCheckStarted || !SOFTWARE_BUSY_STATES.has(softwareStatus?.state)) {
      return undefined;
    }
    timer = window.setTimeout(async () => {
      try {
        const next = await api.appUpdateStatus();
        if (alive && next) setSoftwareStatus(next);
      } catch (e) {
        if (alive) setSoftwareStatus((current) => ({
          ...(current || {}),
          state: "failed",
          message: "软件更新状态读取失败",
        }));
      }
    }, SOFTWARE_UPDATE_POLL_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [softwareCheckStarted, softwareStatus]);

  const checkHomeQbank = async () => {
    if (!user || user.role !== "student") {
      return user?.role === "teacher"
        ? "题库：教师账号使用本机题库"
        : "题库：未登录，跳过班级题库";
    }
    if (adminActive) return "题库：管理员模式，跳过班级题库";
    const settings = getStudentQbankSettings();
    if (!settings.configured) {
      return "题库：未配置班级同步";
    }

    setQbankChecking(true);
    try {
      const info = await api.getQbankUpdateInfo({
        address: settings.address || api.DEFAULT_SYNC_ADDRESS,
        classCode: settings.classCode,
        secret: settings.secret,
      });
      if (!info?.ok) {
        return "题库：检查失败，请稍后再试";
      }
      if (!info.hasUpdate) {
        return "题库：已是最新";
      }
      setQbankUpdate({
        info,
        settings: {
          address: settings.address || api.DEFAULT_SYNC_ADDRESS,
          classCode: settings.classCode,
          secret: settings.secret,
        },
      });
      const count = Number(info.count || 0);
      return count > 0
        ? `题库：发现 ${count} 处更新`
        : "题库：发现待更新内容";
    } catch (e) {
      return "题库：检查失败，请稍后再试";
    } finally {
      setQbankChecking(false);
    }
  };

  const checkAllUpdates = async () => {
    if (updateChecking || qbankChecking || qbankUpdating || SOFTWARE_BUSY_STATES.has(softwareStatus?.state)) {
      return;
    }
    setUpdateChecking(true);
    setQbankUpdate(null);
    setQbankCheckText("题库：正在检查…");
    setSoftwareCheckStarted(false);
    setSoftwareStatus(null);

    let qbankText = "题库：检查失败";
    try {
      qbankText = await checkHomeQbank();
      setQbankCheckText(qbankText);

      setSoftwareCheckStarted(true);
      setSoftwareStatus({ state: "checking" });
      const next = await api.applyAppUpdate();
      setSoftwareStatus(next);
      const softwareText = softwareUpdateSummary(next);
      toast(softwareText ? `${qbankText}；${softwareText}` : qbankText);
    } catch (e) {
      const failed = {
        state: "failed",
        message: e?.message || "检查更新失败",
      };
      setSoftwareStatus(failed);
      const softwareText = softwareUpdateSummary(failed);
      toast(softwareText ? `${qbankText}；${softwareText}` : qbankText);
    } finally {
      setUpdateChecking(false);
    }
  };

  const applyHomeQbankUpdate = async () => {
    if (!qbankUpdate || !user || qbankUpdating) return;
    const { settings } = qbankUpdate;
    setQbankUpdating(true);
    try {
      const result = await api.applyQbankUpdates({
        ...settings,
        userId: user.user_id,
        token: user.token,
      });
      const updated = Number(result.classUpdated || 0) + Number(result.globalUpdated || 0);
      if (!result.ok) {
        toast("暂时连不上，稍后再试");
        return;
      }

      setQbankUpdate(null);
      if (updated > 0 || result.switched) {
        if (result.updatedAt) setQbankLastUpdateAt(result.updatedAt);
        const nextTopics = await refreshHomeQbankData();
        const total = Number(nextTopics?.total ?? topics?.total ?? 0);
        if (result.switched) {
          toast(`已切换到新班级，题库更新完成，共 ${total} 道`);
        } else {
          toast(`题库已更新 ${updated} 处，共 ${total} 道`);
        }
      } else {
        toast("已经是最新");
      }
    } catch (e) {
      toast("暂时连不上，稍后再试");
    } finally {
      setQbankUpdating(false);
    }
  };

  // 题库数量滚动上来，比直接蹦出一个数字好看
  const [shownTotal, setShownTotal] = useState(0);
  useEffect(() => {
    const target = topics?.total;
    if (!target) return undefined;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / 720);
      setShownTotal(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [topics?.total]);

  const chapters = Array.isArray(topics?.chapters) ? topics.chapters.length : null;
  const roleTile = user?.role === "teacher" ? TEACHER_TILE : user ? STUDENT_TILE : null;
  const tiles = roleTile ? [...PRIMARY_TILES, roleTile] : PRIMARY_TILES;
  const softwareBusy = SOFTWARE_BUSY_STATES.has(softwareStatus?.state);
  const updateBusy = updateChecking || qbankChecking || qbankUpdating || softwareBusy;
  const softwareCheckText = softwareCheckStarted ? softwareUpdateSummary(softwareStatus) : "";
  const qbankUpdateCount = Number(qbankUpdate?.info?.count || 0);
  const qbankUpdateClassCount = Number(qbankUpdate?.info?.classCount || 0);
  const qbankUpdateGlobalCount = Number(qbankUpdate?.info?.globalCount || 0);

  return (
    <div className="container wb-page">
      <section className="wb-hero">
        <div className="wb-hero-copy">
          <div className="wb-hero-compact-actions">
            <button
              type="button"
              className="wb-hero-action wb-hero-refresh"
              onClick={() => window.location.reload()}
            >
              <svg
                className="wb-hero-action-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
              刷新
            </button>
            <button
              type="button"
              className="wb-hero-action wb-hero-update"
              onClick={checkAllUpdates}
              disabled={updateBusy}
            >
              <svg
                className="wb-hero-action-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M7 18h10a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.1 9.5 4.5 4.5 0 0 0 7 18Z" />
                <path d="M12 9v6" />
                <path d="m9.5 12.5 2.5 2.5 2.5-2.5" />
              </svg>
              {updateBusy ? "检查中…" : "检查更新"}
            </button>
          </div>
          {(qbankCheckText || softwareCheckText) && (
            <div className="wb-update-report" aria-live="polite">
              {qbankCheckText && <span>{qbankCheckText}</span>}
              {softwareCheckText && <span>{softwareCheckText}</span>}
            </div>
          )}
          <h1 className="h1" style={{ marginTop: 6 }}>
            {user ? `你好，${user.nickname}` : "欢迎使用"}
          </h1>
          <p className="lead" style={{ marginTop: 8, maxWidth: 520 }}>
            {topics
              ? `题库共 ${shownTotal} 道题${chapters ? `、${chapters} 个章节` : ""}。从哪开始都行，勾几道就能排一套练习。`
              : "正在读取题库…"}
          </p>
          <div className="wb-hero-meta">
            {sync?.classCode && (
              <span className="wb-chip">
                <span className="wb-chip-dot" aria-hidden="true" />
                班级 {sync.classCode}
              </span>
            )}
            <button
              type="button"
              className="wb-hero-action"
              onClick={() => navWithTransition(nav, "/settings")}
            >
              <span aria-hidden="true">⚙️</span>
              个人设置
              <span className="wb-hero-action-go" aria-hidden="true">›</span>
            </button>
          </div>
        </div>
        <div className="wb-hero-figure" aria-hidden="true">∫ f(x) dx</div>
      </section>

      {error && <div className="callout warn" style={{ marginTop: 16 }}>{error}</div>}

      <div className={"wb-main wb-main-" + tiles.length}>
        {tiles.map((tile) => (
          <button
            key={tile.title}
            type="button"
            className="wb-tile"
            onClick={() => onTileClick(tile)}
            onMouseMove={tiltMove}
            onMouseLeave={tiltLeave}
            style={{ "--tile-a": tile.a, "--tile-b": tile.b }}
          >
            <span className="wb-tile-icon">{tile.icon}</span>
            <span className="wb-tile-body">
              <strong>{tile.title}</strong>
              <span>{tile.desc}</span>
              {tile.action === "submit" && submitNote && (
                <span
                  style={{
                    marginTop: 6,
                    fontSize: 12.5,
                    lineHeight: 1.5,
                    color: "rgba(255,255,255,.92)",
                    display: "block",
                  }}
                >
                  {submitNote}
                </span>
              )}
            </span>
            <span className="wb-tile-go">
              {tile.action === "submit" ? (submitting ? "提交中…" : "提交 ›") : "进入 ›"}
            </span>
          </button>
        ))}
      </div>

      {user?.role === "student" && myBankCount > 0 && (
        <div className="wb-mine-row" style={{ marginBottom: 14 }}>
          <span className="sm dim">你在这台机器上导入过 {myBankCount} 道题 ·</span>
          <button
            type="button"
            className="wb-pill"
            onClick={() => navWithTransition(nav, "/settings?mybank=1")}
          >
            去管理
          </button>
        </div>
      )}

      <div className="wb-mine">
        <div className="side-title">更多功能</div>
        <div className="wb-mine-row">
          {MORE_BUTTONS.map((btn) => (
            <button
              key={btn.to}
              type="button"
              className="wb-pill"
              onClick={() => navWithTransition(nav, btn.to)}
            >
              <span aria-hidden="true">{btn.icon}</span>
              {btn.label}
            </button>
          ))}
        </div>
      </div>

      {qbankUpdate && (
        <Modal
          title="题库有更新"
          onClose={() => { if (!qbankUpdating) setQbankUpdate(null); }}
          width={460}
        >
          <p className="sm" style={{ marginTop: 0, color: "var(--ink-2)" }}>
            {qbankUpdateCount > 0
              ? <>发现 <strong>{qbankUpdateCount}</strong> 条题库更新。</>
              : "检测到班级题库需要更新。"}
          </p>
          {(qbankUpdateClassCount > 0 || qbankUpdateGlobalCount > 0) && (
            <div className="notice notice-accent">
              {qbankUpdateClassCount > 0 && <div>本班题库：{qbankUpdateClassCount} 条</div>}
              {qbankUpdateGlobalCount > 0 && <div>公共题库：{qbankUpdateGlobalCount} 条</div>}
            </div>
          )}
          {qbankUpdate.info.needsSwitch && (
            <p className="xs dim" style={{ marginTop: 12 }}>
              更新后会把本机题库切换为当前设置中的班级版本。
            </p>
          )}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 20 }}>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setQbankUpdate(null)}
              disabled={qbankUpdating}
            >
              稍后
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={applyHomeQbankUpdate}
              disabled={qbankUpdating}
            >
              {qbankUpdating ? "正在更新…" : "现在更新"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
