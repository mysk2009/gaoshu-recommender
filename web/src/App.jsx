import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import Bank from "./pages/Bank";
import Workbench from "./pages/Workbench";
import Practice from "./pages/Practice";
import Diagnostic from "./pages/Diagnostic";
import Profile from "./pages/Profile";
import StudyBooks from "./pages/StudyBooks";
import Settings from "./pages/Settings";
import Login from "./pages/Login";
import About from "./pages/About";
import Guide from "./pages/Guide";
import Teacher from "./pages/Teacher";
import AdminImport from "./pages/AdminImport";
import AdminPublish from "./pages/AdminPublish";
import AdminReview from "./pages/AdminReview";
import AdminToken from "./pages/AdminToken";
import AdminTeacherNew from "./pages/AdminTeacherNew";
import AdminQuestionNew from "./pages/AdminQuestionNew";
import Leaderboard from "./pages/Leaderboard";
import Modal from "./components/Modal";
import AdminGate from "./components/AdminGate";
import SeedBanner from "./components/SeedBanner";
import OverlapAudit from "./components/OverlapAudit";
import CustomBackgroundLayer from "./components/CustomBackgroundLayer";
import * as api from "./lib/api";
import { startSession, heartbeat, endSession, isSessionEnded } from "./lib/telemetry";
import {
  getUser, setUser, clearUser, setAdminToken, getAdminToken, subscribeAdmin, trackPath,
  getSyncSettings, setSyncSettings, getSyncBackupSettings, getCloudBoardCreds, setCloudBoardCreds,
} from "./lib/store";
import { useQbankAutoRefresh } from "./lib/useQbankAutoRefresh";
import { bindGlobal, isOn, setOn as setSoundOn } from "./lib/sound";
import { feedbackMailto } from "./lib/feedback";
import {
  consumeBackgroundMigrationNotice,
  getConfig,
  listBackgrounds,
  revokeBackgroundUrls,
  subscribeCustomBackgrounds,
} from "./lib/customBackgrounds";
import "./styles/seed.css";

const DISCLAIMER_KEY = "gs_disclaimer_ok";
const DISCLAIMER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOCAL_ENTRY = "http://127.0.0.1:8000";
const TEAM_NAMES = ["牟一诚", "梁杏安", "王奎发", "段泽彬", "马轩容"];
let disclaimerAcknowledgedThisSession = false;
let disclaimerStorageUnavailable = false;

function shouldShowDisclaimer() {
  if (disclaimerStorageUnavailable) return !disclaimerAcknowledgedThisSession;
  try {
    const savedAt = localStorage.getItem(DISCLAIMER_KEY);
    const acknowledgedAt = Date.parse(savedAt || "");
    const age = Date.now() - acknowledgedAt;
    return !(Number.isFinite(acknowledgedAt) && age >= 0 && age < DISCLAIMER_TTL_MS);
  } catch (e) {
    disclaimerStorageUnavailable = true;
    return !disclaimerAcknowledgedThisSession;
  }
}

// 顶栏「更多」里的全部功能入口
const NAV_LINKS = [
  { to: "/bank", icon: "📚", label: "题库", end: true },
  { to: "/practice/start", icon: "✏️", label: "练习单" },
  { to: "/me", icon: "📈", label: "我的档案" },
  { to: "/books/wrong", icon: "🔁", label: "错题本" },
  { to: "/books/favorite", icon: "⭐", label: "收藏本" },
  { to: "/leaderboard", icon: "🏆", label: "排行榜" },
  { icon: "✉️", label: "反馈建议", feedback: true },
  { to: "/settings", icon: "⚙️", label: "设置" },
  { to: "/guide", icon: "❓", label: "使用说明" },
];

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

function Header({ user, authReady, soundOn, onToggleSound }) {
  const loc = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  const navMoreRef = useRef(null);
  const isTeacher = Boolean(user && (user.role === "teacher" || user.role === "admin"));
  const feedbackHref = feedbackMailto(isTeacher ? "teacher" : "student", {
    title: "使用建议",
    page: loc.pathname,
  });

  useEffect(() => { setNavOpen(false); }, [loc.pathname]);

  useEffect(() => {
    if (!navOpen) return undefined;
    const onDown = (ev) => {
      if (navMoreRef.current && !navMoreRef.current.contains(ev.target)) setNavOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [navOpen]);

  return (
    <header className="masthead">
      <div className="masthead-inner">
        <NavLink to="/home" className="brand" title="回首页">
          <span className="brand-mark" aria-hidden="true">∫</span>
          <span className="brand-name">大学数学学科题目推荐系统</span>
          <span className="brand-sub">同济八版 · 上册</span>
        </NavLink>
        <nav className="nav">
          <NavLink to="/home" className={({ isActive }) => (isActive ? "active" : "")}>首页</NavLink>
          <div className="nav-more" ref={navMoreRef}>
            <button
              type="button"
              className={"nav-more-btn" + (navOpen ? " open" : "")}
              onClick={() => setNavOpen((v) => !v)}
              aria-expanded={navOpen}
              aria-haspopup="menu"
            >
              更多
              <span className="nav-caret" aria-hidden="true">▾</span>
            </button>
            {navOpen && (
              <div className="nav-dropdown" role="menu">
                {NAV_LINKS.map((link) => (
                  <React.Fragment key={link.feedback ? "feedback" : link.to}>
                    {link.feedback ? (
                      <Link
                        to={feedbackHref}
                        reloadDocument
                        role="menuitem"
                        onClick={() => setNavOpen(false)}
                      >
                        <span aria-hidden="true">{link.icon}</span>
                        {link.label}
                      </Link>
                    ) : (
                      <NavLink
                        to={link.to}
                        end={link.end}
                        role="menuitem"
                        className={({ isActive }) => (isActive ? "active" : "")}
                        onClick={() => setNavOpen(false)}
                      >
                        <span aria-hidden="true">{link.icon}</span>
                        {link.label}
                      </NavLink>
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        </nav>
        <div className="masthead-actions">
          {!authReady ? (
            <span className="btn btn-sm btn-quiet auth-action" aria-live="polite">正在恢复…</span>
          ) : user ? (
            <NavLink to="/me" className="btn btn-sm btn-quiet auth-action">{user.nickname}</NavLink>
          ) : (
            <NavLink to="/login" className="btn btn-sm btn-quiet auth-action" aria-label="登录 / 注册">
              <span className="auth-label-wide">登录 / 注册</span>
              <span className="auth-label-compact">登录</span>
            </NavLink>
          )}
          <NavLink
            to="/leaderboard"
            className={({ isActive }) => "leaderboard-toggle" + (isActive ? " active" : "")}
            data-tooltip="排行榜"
            aria-label="排行榜"
            title="排行榜"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 4h8v4.5a4 4 0 0 1-8 0V4Z" />
              <path d="M8 6H5.5A2.5 2.5 0 0 0 6 10.8L8.4 12" />
              <path d="M16 6h2.5A2.5 2.5 0 0 1 18 10.8L15.6 12" />
              <path d="M12 12.5V17" />
              <path d="M8.5 20h7" />
              <path d="M9.5 17h5v3h-5z" />
            </svg>
          </NavLink>
          <Link
            to={feedbackHref}
            reloadDocument
            className="leaderboard-toggle header-feedback-toggle"
            data-tooltip="反馈建议"
            aria-label="反馈建议"
            title="反馈建议"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <path d="M3.5 6.5 12 13l8.5-6.5" />
            </svg>
          </Link>
          <NavLink
            to="/settings"
            className={({ isActive }) => "leaderboard-toggle settings-toggle" + (isActive ? " active" : "")}
            data-tooltip="设置"
            aria-label="设置"
            title="设置"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3a2 2 0 1 1 4 0v.1A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.12.38.33.72.6 1 .3.27.68.42 1.1.4h.1a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6.6Z" />
            </svg>
          </NavLink>
          <button
            type="button"
            className="sound-toggle"
            onClick={onToggleSound}
            aria-label={soundOn ? "关闭音效" : "开启音效"}
            aria-pressed={soundOn}
            title="音效"
          >
            <span aria-hidden="true">{soundOn ? "🔊" : "🔇"}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

export default function App() {
  const [authExpired, setAuthExpired] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const loggingOut = useRef(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminOn, setAdminOn] = useState(!!getAdminToken());
  const [adminErr, setAdminErr] = useState("");
  const [adminBusy, setAdminBusy] = useState(false);
  const [seedStatus, setSeedStatus] = useState(null);
  const [seedRetryBusy, setSeedRetryBusy] = useState(false);
  const [seedPollKey, setSeedPollKey] = useState(0);
  const [soundOn, setSoundOnState] = useState(isOn());
  const customBackgroundImages = useRef([]);
  const customBackgroundLoad = useRef(0);
  const [customBackgrounds, setCustomBackgrounds] = useState({
    enabled: false,
    intervalMinutes: 10,
    order: [],
    activeId: "",
    images: [],
  });
  const seedDoneToastShown = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => startSession(), 6000);
    const hb = setInterval(() => heartbeat(), 5 * 60 * 1000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        endSession();
      } else if (isSessionEnded()) {
        startSession();
      }
    };
    const onUnload = () => endSession();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onUnload);
    return () => {
      clearTimeout(timer);
      clearInterval(hb);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onUnload);
    };
  }, []);

  const unlockAdmin = async (t) => {
    const tok = (t || "").trim();
    if (!tok) { setAdminErr("先把口令填上"); return; }
    setAdminBusy(true); setAdminErr("");
    try {
      await api.adminQueue(tok);          // 打一次只读接口验口令，口令错就进不去
      setAdminToken(tok);
      setAdminOn(true);
      setAdminInput("");
      setAdminErr("");
      setAdminOpen(false);
      nav("/admin/import");
      toast("管理员模式已开");
    } catch (e) {
      setAdminErr(e && e.message ? e.message : "口令不对");
    } finally {
      setAdminBusy(false);
    }
  };
  const [user, setU] = useState(getUser());
  const [authReady, setAuthReady] = useState(() => Boolean(getUser()));
  const [welcome, setWelcome] = useState(() => shouldShowDisclaimer());
  const [adminInput, setAdminInput] = useState("");
  const nav = useNavigate();
  const loc = useLocation();

  const clientStateSnapshot = useCallback((nextUser) => ({
    user: nextUser ?? null,
    sync_settings: getSyncBackupSettings(),
    cloud_board: getCloudBoardCreds(),
  }), []);

  const backupClientState = useCallback((nextUser) => (
    api.saveClientState(clientStateSnapshot(nextUser)).catch(() => {})
  ), [clientStateSnapshot]);

  // A browser/profile with an empty localStorage can recover from the
  // per-user JSON backup before any page starts fetching data.
  useEffect(() => {
    let alive = true;
    const current = getUser();
    if (current) {
      setAuthReady(true);
      backupClientState(current);
      return () => { alive = false; };
    }
    api.getClientState()
      .then((state) => {
        if (!alive) return;
        if (state?.sync_settings) setSyncSettings(state.sync_settings);
        if (state?.cloud_board) setCloudBoardCreds(state.cloud_board);
        const restoredUser = state?.user || null;
        if (restoredUser) setUser(restoredUser);
        setU(restoredUser);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setAuthReady(true);
      });
    return () => { alive = false; };
  }, [backupClientState]);

  useEffect(() => {
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => backupClientState(getUser()), 160);
    };
    window.addEventListener("gs-client-state-change", schedule);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("gs-client-state-change", schedule);
    };
  }, [backupClientState]);

  // 记住上一个站内页面：退出教师入口、登录完都靠它回到原来的地方。
  useEffect(() => {
    trackPath(loc.pathname);
  }, [loc.pathname]);



  // 滚动显现：内容滚进视口才浮现。
  // 列表是异步渲染的，effect 跑的时候还没有 .qlist > article，所以这里等 DOM 出现再挂观察器。
  useEffect(() => {
    const SELECTOR = ".qlist > article, .settings-hub-card, .wb-tile, .panel, .card";
    let io = null;
    let timer = 0;
    let tries = 0;
    let disposed = false;

    const attach = () => {
      if (disposed) return;
      const nodes = Array.from(document.querySelectorAll(SELECTOR));
      if (!nodes.length) {
        if (tries++ < 14) timer = window.setTimeout(attach, 220);
        return;
      }

      if (typeof IntersectionObserver !== "function") {
        nodes.forEach((n) => n.classList.add("p-in"));
        return;
      }

      // 不预判视口：元素刚渲染时还没完成布局，量出来的位置是 0，预判会误判成"都在首屏"。
      // 直接全挂上，IntersectionObserver 对已经在视口里的元素会立刻回调，等于立刻显现。
      if (!nodes.length) return;
      nodes.forEach((n) => n.classList.add("p-reveal"));

      io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            entry.target.classList.add("p-in");
            io.unobserve(entry.target);
          });
        },
        { threshold: 0.06, rootMargin: "0px 0px -32px 0px" }
      );
      nodes.forEach((n) => io.observe(n));

      // 兜底：3 秒内没触发就全部显示，绝不留空白
      timer = window.setTimeout(() => {
        nodes.forEach((n) => n.classList.add("p-in"));
      }, 3000);
    };

    attach();

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      if (io) io.disconnect();
    };
  }, [loc.pathname]);

  // 点击涟漪：点哪个按钮就从那个位置荡开一圈水纹（纯 DOM，不碰 React 状态）
  useEffect(() => {
    const RIPPLE_TARGETS = ".btn, .wb-tile, .wb-pill, .settings-hub-card, .chip, .nav-more-btn, .wb-hero-action";
    const onDown = (ev) => {
      const el = ev.target.closest(RIPPLE_TARGETS);
      if (!el || el.dataset.noRipple === "1") return;
      const rect = el.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      const dot = document.createElement("span");
      dot.className = "p-ripple";
      dot.style.width = dot.style.height = `${size}px`;
      dot.style.left = `${ev.clientX - rect.left - size / 2}px`;
      dot.style.top = `${ev.clientY - rect.top - size / 2}px`;
      el.appendChild(dot);
      window.setTimeout(() => dot.remove(), 640);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);

  // 光标跟随的柔光：只写两个 CSS 变量，不触发 React 重渲染
  useEffect(() => {
    let frame = 0;
    const onMove = (ev) => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        document.documentElement.style.setProperty("--mx", ev.clientX + "px");
        document.documentElement.style.setProperty("--my", ev.clientY + "px");
        // 归一化的 0~1，背景网格拿它做轻微视差
        document.documentElement.style.setProperty("--mxn", (ev.clientX / window.innerWidth).toFixed(3));
        document.documentElement.style.setProperty("--myn", (ev.clientY / window.innerHeight).toFixed(3));
        frame = 0;
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);


  const toggleSound = useCallback(() => {
    setSoundOnState(setSoundOn(!isOn()));
  }, []);

  useEffect(() => {
    const cleanup = bindGlobal();
    const syncSound = () => setSoundOnState(isOn());
    const onStorage = (event) => {
      if (event.key === "gs_sound") syncSound();
    };
    window.addEventListener("gs-sound-change", syncSound);
    window.addEventListener("storage", onStorage);
    return () => {
      cleanup();
      window.removeEventListener("gs-sound-change", syncSound);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);

  // 运营页不弹免责声明：灰层会盖住口令框，管理员点不到「进入」。
  useEffect(() => {
    if (loc.pathname.startsWith("/admin") && welcome) setWelcome(false);
  }, [loc.pathname, welcome]);

  useEffect(() => {
    // 管理员状态（页脚「运营」入口是否出现）跟着口令变，换页也同步一次
    const sync = () => {
      const on = !!getAdminToken();
      setAdminOn(on);
      if (!on) {
        setAdminInput("");
        setAdminErr("");
      }
    };
    sync();
    return subscribeAdmin(sync);
  }, []);

  useEffect(() => {
    if (!adminOpen) {
      setAdminInput("");
      setAdminErr("");
    }
  }, [adminOpen]);

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    window.clearTimeout(window.__gsToast);
    window.__gsToast = window.setTimeout(() => setToastMsg(""), 2600);
  }, []);

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      const loadId = ++customBackgroundLoad.current;
      try {
        const [images, config] = await Promise.all([listBackgrounds(), getConfig()]);
        if (!alive || loadId !== customBackgroundLoad.current) {
          revokeBackgroundUrls(images);
          return;
        }
        const previousImages = customBackgroundImages.current;
        customBackgroundImages.current = images;
        setCustomBackgrounds({ ...config, images });
        revokeBackgroundUrls(previousImages);
        const notice = consumeBackgroundMigrationNotice();
        if (notice?.message) toast(notice.message);
      } catch (error) {
        if (alive) revokeBackgroundUrls([]);
      }
    };
    const unsubscribe = subscribeCustomBackgrounds(refresh);
    refresh();
    return () => {
      alive = false;
      unsubscribe();
      revokeBackgroundUrls(customBackgroundImages.current);
      customBackgroundImages.current = [];
    };
  }, [toast]);

  useQbankAutoRefresh({
    enabled: authReady && (loc.pathname === "/bank" || loc.pathname === "/settings"),
    user,
    toast,
  });

  useEffect(() => {
    let cancelled = false;
    let timer = null;

    const poll = async () => {
      try {
        const status = await api.seedStatus();
        if (cancelled) return;
        setSeedStatus(status);
        if (status.state === "running") {
          seedDoneToastShown.current = false;
          timer = window.setTimeout(poll, 1500);
        } else if (status.state === "done") {
          if (Number(status.total || 0) > 0 && !seedDoneToastShown.current) {
            seedDoneToastShown.current = true;
            toast(`题库导入完成，共 ${Number(status.ok || 0).toLocaleString("zh-CN")} 道`);
          }
        }
      } catch (e) {
        // 服务刚启动时允许短暂连不上；恢复后继续同步导入进度。
        if (!cancelled) timer = window.setTimeout(poll, 1500);
      }
    };

    poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [seedPollKey, toast]);

  const retrySeed = async () => {
    const token = getAdminToken();
    if (!token) {
      setAdminInput("");
      setAdminErr("重试导入需要管理员口令");
      setAdminOpen(true);
      return;
    }
    setSeedRetryBusy(true);
    setAdminErr("");
    try {
      const status = await api.retrySeed(token);
      seedDoneToastShown.current = false;
      setSeedStatus(status);
      setSeedPollKey((n) => n + 1);
      toast("已重新开始导入题库");
    } catch (e) {
      if (e.status === 403) {
        setAdminErr(e.message || "管理员口令不正确");
        setAdminOpen(true);
      } else {
        toast(e.message || "重试失败");
      }
    } finally {
      setSeedRetryBusy(false);
    }
  };

  const doLogin = useCallback((u) => {
    loggingOut.current = false;
    api.setLoggingOut(false);
    setUser(u);
    setU(u);
    setAuthReady(true);
    setAuthExpired(false);
    backupClientState(u);
  }, [backupClientState]);

  const doLogout = useCallback(async () => {
    loggingOut.current = true;
    api.setLoggingOut(true);
    try {
      if (user && user.token) await api.logout();
    } catch (e) {
      // 服务端不可达时仍清掉本机登录态，避免界面继续显示已登录。
    } finally {
      clearUser();
      setU(null);
      setAuthReady(true);
      setAuthExpired(false);
      backupClientState(null);
      nav("/");
      window.setTimeout(() => {
        loggingOut.current = false;
        api.setLoggingOut(false);
      }, 2000);
    }
  }, [backupClientState, nav, user]);

  // 只要打开系统就把云端叫醒（10 分钟内不重复）：不登录、不进班也拉，
  // 免得老师必须先点「进入班级看板」才等到冷启动结束。
  useEffect(() => {
    const WARM_KEY = "gs_cloud_warm_at";
    const last = Number(window.localStorage.getItem(WARM_KEY) || 0);
    if (Date.now() - last < 10 * 60 * 1000) return;
    window.localStorage.setItem(WARM_KEY, String(Date.now()));
    api.cloudWarmup().catch(() => {});
  }, []);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== "gs_user") return;
      let next = null;
      if (e.newValue) {
        try { next = JSON.parse(e.newValue); } catch (err) { next = null; }
      }
      setUser(next);
      setU(next);
      if (user && !next) {
        setAuthExpired(true);
        toast("登录已在其他标签页失效，请重新登录");
      } else {
        setAuthExpired(false);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [toast, user]);

  useEffect(() => {
    const onAuthExpired = () => {
      // 显式退出时会主动撤销 token；忽略同时到达的 401，避免退出后误显示“登录失效”。
      if (loggingOut.current) return;
      setU(null);
      setAuthExpired(true);
      toast("登录已失效，请重新登录");
      const path = window.location.pathname;
      if (path === "/settings" || path.startsWith("/teacher")) {
        nav("/login", { replace: true, state: { authExpired: true } });
      }
    };
    window.addEventListener("gs-auth-expired", onAuthExpired);
    return () => window.removeEventListener("gs-auth-expired", onAuthExpired);
  }, [nav, toast]);

  const ctx = {
    user, authExpired, doLogin, doLogout, toast, seedStatus,
    soundOn, toggleSound,
  };
  const isPracticeQuestion = loc.pathname.startsWith("/practice/") &&
    loc.pathname !== "/practice/start";

  return (
    <Ctx.Provider value={ctx}>
      <OverlapAudit />
      <div className={`shell${customBackgrounds.enabled && customBackgrounds.images.length ? " has-custom-background" : ""}`}>
      <CustomBackgroundLayer settings={customBackgrounds} />
      <div className="p-aurora-spin" aria-hidden="true" />
      <div className="p-bg-grid" aria-hidden="true" />
      <div className="p-motes" aria-hidden="true" />
      <div className="p-cursor-glow" aria-hidden="true" />
        <Header user={user} authReady={authReady} soundOn={soundOn} onToggleSound={toggleSound} />
        <SeedBanner status={seedStatus} onRetry={retrySeed} retrying={seedRetryBusy} />
        <main className="page">
          <Routes>
            <Route path="/" element={<Workbench />} />
            <Route path="/home" element={<Workbench />} />
            <Route path="/bank" element={<Bank />} />
            <Route path="/practice/:id" element={<Practice />} />
            <Route path="/diagnostic" element={<Diagnostic />} />
            <Route path="/me" element={<Profile />} />
            <Route path="/books/:kind" element={<StudyBooks />} />
            <Route path="/leaderboard" element={<Leaderboard />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/login" element={<Login />} />
            <Route path="/about" element={<About />} />
            <Route path="/guide" element={<Guide />} />
            <Route path="/teacher" element={<Teacher />} />
            <Route path="/teacher/class" element={<Teacher section="class" />} />
            <Route path="/teacher/review" element={<Teacher section="review" />} />
            <Route path="/teacher/reports" element={<Teacher section="reports" />} />
            <Route path="/teacher/publish" element={<Teacher section="publish" />} />
            <Route path="/teacher/roster" element={<Teacher section="roster" />} />
            <Route path="/admin/import" element={<AdminGate><AdminImport /></AdminGate>} />
            <Route path="/admin/publish" element={<AdminGate adminOnly><AdminPublish /></AdminGate>} />
            <Route path="/admin/review" element={<AdminGate><AdminReview /></AdminGate>} />
            <Route path="/admin/token" element={<AdminGate adminOnly><AdminToken /></AdminGate>} />
            <Route path="/admin/teacher-new" element={<AdminGate adminOnly><AdminTeacherNew /></AdminGate>} />
            <Route path="/admin/question-new" element={<AdminGate><AdminQuestionNew /></AdminGate>} />
            <Route path="*" element={<div className="container"><div className="empty">这一页不存在。<NavLink to="/bank" style={{ color: "var(--accent)" }}>回题库</NavLink></div></div>} />
          </Routes>
        </main>
        {/* 做题页底部固定操作条会与文档流末尾的版权页脚争夺视口底线。 */}
        {!isPracticeQuestion && (
          <footer className="footer" data-site-footer>
            <div className="footer-inner">
              <span className="footer-credit">
                开发者：牟一诚　·　指导教师：韩邦合　·　
                <details
                  className="footer-team"
                  onToggle={(event) => {
                    const details = event.currentTarget;
                    if (!details.open) return;
                    window.requestAnimationFrame(() => {
                      details.querySelector(".footer-team-list")
                        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
                    });
                  }}
                >
                  <summary>团队 ▼</summary>
                  <div className="footer-team-list">
                    {TEAM_NAMES.map((name) => <span key={name}>{name}</span>)}
                  </div>
                </details>
              </span>
              <NavLink to="/guide">使用说明</NavLink>
              <NavLink to="/about">免责声明</NavLink>
              <NavLink to="/teacher">教师</NavLink>
              <button
                type="button"
                className="footer-admin"
                onClick={() => {
                  // 已经在管理员模式：直接进运营页，不再二次要口令；退出走运营页里的「退出管理员」
                  if (adminOn) { nav("/admin/import"); return; }
                  setAdminInput("");
                  setAdminErr("");
                  setAdminOpen(true);
                }}
              >
                管理员
              </button>
              <span className="footer-version">V2.0</span>
            </div>
          </footer>
        )}
      </div>

      {toastMsg && <div className="toast">{toastMsg}</div>}

      {welcome && (
        <Modal title="免责声明" onClose={() => setWelcome(false)}>
          <p className="sm" style={{ marginTop: 0, lineHeight: 1.9 }}>
            本程序为个人开发的本地学习工具，用于高等数学题目的检索、练习与错题整理，不用于经营活动，
            不提供学历教育或培训服务。
          </p>
          <p className="sm" style={{ lineHeight: 1.9 }}>
            题库内容取自 1987—2025 年全国硕士研究生招生考试数学（一）试题、
            第 9—16 届全国大学生数学竞赛初赛及决赛试题、同济大学《高等数学》（第八版）教材习题，
            著作权属于原著作权人。本程序未取得授权，仅将其用于个人学习，不销售、不对外提供下载。
            著作权人认为内容侵犯其权益的，可联系维护者，核实后于 24 小时内移除。
          </p>
          <p className="sm" style={{ lineHeight: 1.9 }}>
            题目与解析由人工整理并使用自动化工具辅助标注，可能存在错误，答案以教材及考试官方公布的答案为准。
            AI 讲解由使用者自行提供的第三方模型密钥调用，生成内容由该模型产生，费用自理，密钥不收集、不上传。
          </p>
          <p className="dim xs">全部条款见页脚「免责声明」，可随时查阅。</p>
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                disclaimerAcknowledgedThisSession = true;
                try {
                  localStorage.setItem(DISCLAIMER_KEY, new Date().toISOString());
                } catch (e) {
                  // 本地存储不可用时仍允许关闭；本次会话内不再重复弹出。
                }
                setWelcome(false);
              }}
            >
              我已阅读并同意
            </button>
          </div>
        </Modal>
      )}

      {adminOpen && (
        <Modal title="管理员口令" onClose={() => setAdminOpen(false)}>
          <input
            className="input" type="password" placeholder="输入口令"
            autoComplete="new-password"
            value={adminInput} onChange={(e) => { setAdminInput(e.target.value); if (adminErr) setAdminErr(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") unlockAdmin(adminInput); }}
          />
          {adminErr && (
            <div className="notice" style={{ marginTop: 12, borderLeftColor: "var(--bad)" }}>{adminErr}</div>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button
              type="button" className="btn btn-primary" disabled={adminBusy}
              onClick={() => unlockAdmin(adminInput)}
            >
              {adminBusy ? "校验中…" : "进入运营页"}
            </button>
            <button type="button" className="btn" onClick={() => setAdminOpen(false)}>取消</button>
          </div>
          <p className="dim xs" style={{ marginBottom: 0 }}>
            口令只有一处校验，不提示对错以外的东西。退出管理员模式请到设置页清除。
          </p>
        </Modal>
      )}
    </Ctx.Provider>
  );
}
