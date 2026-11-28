import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import {
  getAdminToken, setPractice, subscribeAdmin,
  getStudentQbankSettings, setQbankLastUpdateAt,
} from "../lib/store";
import ChapterTree from "../components/ChapterTree";
import FilterBar from "../components/FilterBar";
import LevelHist from "../components/LevelHist";
import QuestionCard from "../components/QuestionCard";
import DifficultyBar from "../components/DifficultyBar";
import ExportDialog from "../components/ExportDialog";
import Formula from "../components/Formula";
import QuestionImages from "../components/QuestionImages";
import SolutionModal from "../components/SolutionModal";
import Modal from "../components/Modal";
import { formatSource } from "../lib/source";
import {
  QBANK_AUTO_REFRESH_EVENT,
  QBANK_VERSION_CHANGED_EVENT,
} from "../lib/useQbankAutoRefresh";

export default function Bank() {
  const { user, toast, seedStatus } = useApp();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [topics, setTopics] = useState(null);
  const [data, setData] = useState({ items: [], total: 0, page: 1, size: 20 });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [picked, setPicked] = useState([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [rail, setRail] = useState(null);
  const [solutionOpen, setSolutionOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [qInput, setQInput] = useState("");
  const [adminToken, setAdminTokenState] = useState(getAdminToken());
  const [deleting, setDeleting] = useState(false);
  const [qbankUpdating, setQbankUpdating] = useState(false);
  const [qbankUpdateInfo, setQbankUpdateInfo] = useState(null);
  const [qbankSwitchConfirm, setQbankSwitchConfirm] = useState(false);
  const [refreshingBank, setRefreshingBank] = useState(false);
  const [newQuestionsNotice, setNewQuestionsNotice] = useState(null);
  const [originFilter, setOriginFilter] = useState("all");
  const [myQuestionCount, setMyQuestionCount] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const qTimer = useRef(null);
  const seq = useRef(0);
  const mybankSeq = useRef(0);
  const seedWasRunning = useRef(false);
  const isEditor = !!adminToken || user?.role === "teacher";
  const qbankConfig = useMemo(() => getStudentQbankSettings(), [user?.user_id, user?.token]);
  const qbankAddress = qbankConfig.address || api.DEFAULT_SYNC_ADDRESS;

  useEffect(() => subscribeAdmin(() => setAdminTokenState(getAdminToken())), []);

  const filters = useMemo(() => ({
    kp: sp.get("kp") || null,
    chapter: sp.get("chapter") || null,
    section: sp.get("section") || null,
    level_min: sp.get("level_min") !== null ? Number(sp.get("level_min")) : null,
    level_max: sp.get("level_max") !== null ? Number(sp.get("level_max")) : null,
    src: sp.get("src") || null,
    type: sp.get("type") || null,
    q: sp.get("q") || "",
    sort: sp.get("sort") || "created_at",
    page: Number(sp.get("page") || 1),
    size: Number(sp.get("size") || 20),
  }), [sp]);

  const patch = useCallback((next) => {
    const p = new URLSearchParams(sp);
    if (Object.keys(next).some((k) => k !== "page")) p.delete("page");
    Object.entries(next).forEach(([k, v]) => {
      if (v === null || v === undefined || v === "" || (k === "page" && v === 1)) p.delete(k);
      else if (k === "sort" && v === "created_at") p.delete(k);
      else if (k === "size" && v === 20) p.delete(k);
      else p.set(k, String(v));
    });
    setSp(p, { replace: true });
  }, [sp, setSp]);

  useEffect(() => {
    window.clearTimeout(qTimer.current);
    setQInput(filters.q || "");
  }, [filters.q]);

  useEffect(() => () => window.clearTimeout(qTimer.current), []);

  useEffect(() => {
    api.topics().then(setTopics).catch((e) => setErr(e.message));
  }, []);

  useEffect(() => {
    // 登录用户变化时先清掉旧列表，避免短暂显示上一位用户的 my_status / 折叠结果。
    setData({ items: [], total: 0, page: 1, size: 20 });
    setPicked([]);
    setMyQuestionCount(null);
  }, [user && user.user_id]);

  const loadMyQuestionCount = useCallback(async () => {
    const id = ++mybankSeq.current;
    if (!user || user.role !== "student") {
      setMyQuestionCount(null);
      return null;
    }
    try {
      const result = await api.mybankQuestions();
      if (id !== mybankSeq.current) return null;
      const count = Array.isArray(result?.items) ? result.items.length : 0;
      setMyQuestionCount(count);
      return count;
    } catch (e) {
      if (id === mybankSeq.current) setMyQuestionCount(null);
      return null;
    }
  }, [user?.user_id, user?.role, user?.token]);

  const loadBankQuestions = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    const params = { ...filters, user_id: user ? user.user_id : undefined };
    try {
      const next = await api.questions(params);
      if (id !== seq.current) return;
      setData(next);
      setErr("");
      return next;
    } catch (e) {
      if (id === seq.current) setErr(e.message);
      return null;
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [filters, user]);

  useEffect(() => {
    loadBankQuestions();
  }, [loadBankQuestions, reloadTick]);

  useEffect(() => {
    loadMyQuestionCount();
  }, [loadMyQuestionCount, reloadTick]);

  useEffect(() => {
    if (seedWasRunning.current && seedStatus?.state === "done") {
      setReloadTick((n) => n + 1);
      api.topics().then(setTopics).catch(() => {});
    }
    seedWasRunning.current = seedStatus?.state === "running";
  }, [seedStatus?.state]);

  const refreshQbankMeta = useCallback(async () => {
    if (!user || user.role !== "student") {
      setQbankUpdateInfo(null);
      return;
    }
    try {
      const updateResult = await api.getQbankUpdateInfo({
        address: qbankAddress,
        classCode: qbankConfig.classCode,
        secret: qbankConfig.secret,
      });
      setQbankUpdateInfo(updateResult);
    } catch (e) {
      setQbankUpdateInfo(null);
    }
  }, [user, qbankConfig.configured, qbankConfig.classCode, qbankConfig.secret, qbankAddress]);

  useEffect(() => {
    refreshQbankMeta();
  }, [refreshQbankMeta]);

  useEffect(() => {
    const onAutoRefresh = () => {
      setPicked([]);
      setReloadTick((value) => value + 1);
      api.topics().then(setTopics).catch(() => {});
      refreshQbankMeta();
    };
    window.addEventListener(QBANK_AUTO_REFRESH_EVENT, onAutoRefresh);
    return () => window.removeEventListener(QBANK_AUTO_REFRESH_EVENT, onAutoRefresh);
  }, [refreshQbankMeta]);

  useEffect(() => {
    const onVersionChanged = (event) => {
      const detail = event?.detail || {};
      setNewQuestionsNotice({
        ...detail,
        message: detail.delta > 0
          ? `老师发布了新题目（新增 ${detail.delta} 道）`
          : "老师发布了新题目",
      });
    };
    window.addEventListener(QBANK_VERSION_CHANGED_EVENT, onVersionChanged);
    return () => window.removeEventListener(QBANK_VERSION_CHANGED_EVENT, onVersionChanged);
  }, []);

  const refreshBankNow = useCallback(async () => {
    if (refreshingBank) return null;
    setRefreshingBank(true);
    setNewQuestionsNotice(null);
    setPicked([]);
    try {
      const [next, nextTopics] = await Promise.all([
        loadBankQuestions(),
        api.topics().catch(() => null),
        loadMyQuestionCount(),
      ]);
      if (nextTopics) setTopics(nextTopics);
      if (next) toast(`题库已刷新，共 ${Number(next.total || 0)} 道`);
      return next;
    } finally {
      setRefreshingBank(false);
    }
  }, [loadBankQuestions, loadMyQuestionCount, refreshingBank, toast]);

  const runQbankUpdate = async () => {
    if (!user || qbankUpdating) return;
    setQbankUpdating(true);
    try {
      const result = await api.applyQbankUpdates({
        address: qbankAddress,
        classCode: qbankConfig.classCode,
        secret: qbankConfig.secret,
        userId: user.user_id,
        token: user.token,
      });
      const updated = Number(result.classUpdated || 0) + Number(result.globalUpdated || 0);
      if (result.ok && (updated > 0 || result.switched)) {
        setQbankLastUpdateAt(result.updatedAt);
        setReloadTick((n) => n + 1);
        api.topics().then(setTopics).catch(() => {});
      }
      if (result.switched) {
        toast("已切换到新班级，本机题库已换成该班版本");
      } else if (result.ok && updated > 0) {
        toast(`题库已更新 ${updated} 处`);
      } else if (result.ok) {
        toast("已经是最新的");
      } else {
        toast("暂时连不上，稍后再试");
      }
      await refreshQbankMeta();
    } catch (e) {
      toast("暂时连不上，稍后再试");
    } finally {
      setQbankUpdating(false);
    }
  };

  const updateQbankNow = async () => {
    if (!user || user.role !== "student" || qbankUpdating) return;
    try {
      const status = await api.qbankStatus();
      const currentClassCode = String(status?.class_code || "").trim().toUpperCase();
      if (qbankConfig.classCode && qbankConfig.classCode !== currentClassCode) {
        setQbankSwitchConfirm(true);
        return;
      }
      await runQbankUpdate();
    } catch (e) {
      toast("暂时连不上，稍后再试");
    }
  };

  const confirmQbankSwitch = async () => {
    setQbankSwitchConfirm(false);
    await runQbankUpdate();
  };

  const refreshAfterVersionNotice = async () => {
    if (newQuestionsNotice?.source === "cloud" && user?.role === "student") {
      setNewQuestionsNotice(null);
      await updateQbankNow();
      return;
    }
    await refreshBankNow();
  };

  const onPickLevel = (range) => {
    if (!range) patch({ level_min: null, level_max: null });
    else patch({ level_min: range[0], level_max: range[1] });
  };

  const togglePick = (qid) => {
    setPicked((p) => (p.includes(qid) ? p.filter((x) => x !== qid) : [...p, qid]));
  };

  const visibleItems = useMemo(() => (
    data.items || []
  ).filter((q) => {
    if (originFilter === "all") return true;
    return (q.origin || "official") === originFilter;
  }), [data.items, originFilter]);

  const pageIds = useMemo(() => visibleItems.map((q) => q.id), [visibleItems]);
  const allPagePicked = pageIds.length > 0 && pageIds.every((qid) => picked.includes(qid));

  const canDeleteQuestion = (q) => {
    if (isEditor) return true;
    return user?.role === "student"
      && q.origin === "student"
      && Number(q.origin_user) === Number(user.user_id);
  };

  const togglePagePicks = () => {
    if (allPagePicked) {
      const pageSet = new Set(pageIds);
      setPicked((items) => items.filter((qid) => !pageSet.has(qid)));
      return;
    }
    setPicked((items) => [...items, ...pageIds.filter((qid) => !items.includes(qid))]);
  };

  const clearAllFilters = () => {
    setQInput("");
    setSp(new URLSearchParams(), { replace: true });
  };

  const showFilters = () => {
    document.getElementById("bank-side")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // 提交动作统一由工作台就地触发，题库页不再承载提交入口。

  const goPractice = () => {
    if (picked.length === 0) {
      nav("/practice/start");
      return;
    }
    setPractice({ ids: picked, index: 0, source: "自选练习单" });
    nav(`/practice/${picked[0]}`);
  };

  const hideOne = async (qid) => {
    if (!user) { toast("先登录，折叠才只影响你自己"); return; }
    try {
      await api.hideQuestion(qid, user.user_id);
      setData((d) => ({ ...d, items: d.items.filter((x) => x.id !== qid), total: Math.max(0, d.total - 1) }));
      toast("已折叠，可在设置里恢复");
    } catch (e) { toast(e.message); }
  };

  const deleteOne = (qid) => {
    const question = data.items.find((item) => item.id === qid);
    if (!question || !canDeleteQuestion(question)) return;
    setDeleteConfirm({ type: "one", qid, student: !isEditor });
  };

  const deletePicked = () => {
    if (!isEditor || picked.length === 0) return;
    setDeleteConfirm({ type: "picked" });
  };

  const confirmDelete = async () => {
    const action = deleteConfirm;
    if (!action) return;
    setDeleteConfirm(null);
    setDeleting(true);
    try {
      if (action.type === "one" && action.student) {
        const result = await api.mybankDelete([action.qid]);
        const removed = Number(result.ok) > 0;
        if (removed) {
          setData((current) => ({
            ...current,
            items: current.items.filter((item) => item.id !== action.qid),
            total: Math.max(0, current.total - 1),
          }));
          setPicked((items) => items.filter((qid) => qid !== action.qid));
          toast("已删除自己导入的题");
          api.topics().then(setTopics).catch(() => {});
          loadMyQuestionCount();
        } else {
          const rejected = (result.forbidden || []).length;
          const failed = (result.failed || []).length;
          toast(rejected ? "被拒：这道题不是你导入的" : `删除失败 ${failed} 道`);
        }
        return;
      }

      if (action.type === "one") {
        await api.softDeleteQuestion(action.qid, api.editorHeaders(adminToken, user?.token));
        setData((current) => ({
          ...current,
          items: current.items.filter((item) => item.id !== action.qid),
          total: Math.max(0, current.total - 1),
        }));
        setPicked((items) => items.filter((qid) => qid !== action.qid));
        toast("已删除，可在运营页恢复");
        api.topics().then(setTopics).catch(() => {});
        return;
      }

      const results = await Promise.allSettled(
        picked.map((qid) => api.softDeleteQuestion(
          qid, api.editorHeaders(adminToken, user?.token),
        )),
      );
      const removed = picked.filter((_, index) => results[index].status === "fulfilled");
      const failed = results.filter((result) => result.status === "rejected");
      setPicked((items) => items.filter((qid) => !removed.includes(qid)));
      if (removed.length) {
        const gone = new Set(removed);
        setData((current) => ({
          ...current,
          items: current.items.filter((item) => !gone.has(item.id)),
          total: Math.max(0, current.total - removed.length),
        }));
        api.topics().then(setTopics).catch(() => {});
      }
      if (failed.length) {
        toast(`已删除 ${removed.length} 道，${failed.length} 道失败：${failed[0].reason?.message || "请重试"}`);
      } else {
        toast(`已删除 ${removed.length} 道，可在运营页恢复`);
      }
    } catch (e) {
      toast(e.message);
    } finally {
      setDeleting(false);
    }
  };

  const onHover = (q) => {
    setRail(q);
  };

  const openRail = (q) => {
    setRail(q);
    setSolutionOpen(true);
  };

  const closeRail = useCallback(() => {
    setSolutionOpen(false);
  }, []);

  const openPractice = (q) => {
    const ids = (data.items || []).map((x) => x.id);
    setPractice({ ids, index: Math.max(0, ids.indexOf(q.id)), source: "题库顺序" });
    nav(`/practice/${q.id}`, { state: { from: "bank" } });
  };

  const scopeHist = useMemo(() => {
    if (!topics) return { hist: [], label: "全部题目" };
    if (filters.section) {
      for (const ch of topics.chapters) {
        const sec = (ch.children || []).find((x) => x.name === filters.section);
        if (sec) return { hist: sec.level_hist, label: `${ch.name} · ${sec.name}` };
      }
    }
    if (filters.chapter) {
      const ch = topics.chapters.find((x) => x.name === filters.chapter);
      if (ch) return { hist: ch.level_hist, label: ch.name };
    }
    if (filters.kp) {
      const k = (topics.kps || []).find((x) => x.kp === filters.kp);
      if (k && k.level_hist) return { hist: k.level_hist, label: filters.kp };
    }
    return { hist: topics.level_hist, label: "全部题目" };
  }, [topics, filters.chapter, filters.section, filters.kp]);

  const pageNow = data.page || filters.page || 1;
  const sizeNow = data.size || filters.size || 20;
  const totalPages = Math.max(1, Math.ceil((data.total || 0) / sizeNow));
  const practiceCounts = topics?.practice_counts;
  const qbankUpdateText = qbankUpdateInfo?.classCount > 0 && qbankUpdateInfo?.globalCount > 0
    ? `题库有更新（班级 ${qbankUpdateInfo.classCount} 处 · 题库 ${qbankUpdateInfo.globalCount} 处）`
    : `题库有更新（${qbankUpdateInfo?.count || 0} 处）`;

  return (
    <div className="bank-page">
      <div className="bank-hero-frame">
        <section className="hero-band">
          <div className="bleed-inner bank-hero-inner">
            <div className="bank-hero-copy">
              <div className="label">题库</div>
              <h1 className="h1 h1-hero" style={{ marginTop: 6 }}>筛出要练的题</h1>
              <p className="lead" style={{ marginTop: 8, maxWidth: 440 }}>
                {user?.role === "student" ? (
                  <>
                    题库共 <span className="num" style={{ color: "var(--ink)" }}>{practiceCounts ? practiceCounts.practice : "—"}</span> 道题
                    {myQuestionCount !== null && (
                      <>
                        <span className="dim"> · </span>
                        其中自己导入的 <span className="num" style={{ color: "var(--ink)" }}>{myQuestionCount}</span> 道
                      </>
                    )}
                  </>
                ) : practiceCounts ? (
                  <>
                    可练 <span className="num" style={{ color: "var(--ink)" }}>{practiceCounts.practice}</span>
                    {" / "}
                    待修 <span className="num" style={{ color: "var(--warn, #a15c00)" }}>{practiceCounts.needs_attention}</span>
                    <span className="dim"> · 未删除全库 {practiceCounts.total} 道</span>
                    {" "}· 按章节、难度、出处、题型筛，勾几道就能排成练习单。
                  </>
                ) : (
                  <>
                    共 <span className="num" style={{ color: "var(--ink)" }}>{loading ? "—" : data.total}</span> 道
                    {" "}· 按章节、难度、出处、题型筛，勾几道就能排成练习单。
                  </>
                )}
              </p>
            </div>
          </div>
        </section>
        <div className="bleed-inner bank-actions-frame">
          <div className="bank-actions">
            <button
              type="button"
              className="btn"
              onClick={refreshBankNow}
              disabled={refreshingBank}
            >
              {refreshingBank ? "刷新中…" : "刷新题库"}
            </button>
            {isEditor && picked.length > 0 && (
              <button type="button" className="btn btn-bad" onClick={deletePicked} disabled={deleting}>
                批量删除（{picked.length}）
              </button>
            )}
            <button type="button" className="btn" onClick={showFilters} id="mobile-filter">筛选</button>
            {user?.role === "student" && qbankUpdateInfo?.hasUpdate && (
              <span className="notice" style={{ margin: 0, padding: "6px 10px" }}>
                {qbankUpdateText}
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  style={{ marginLeft: 8 }}
                  onClick={updateQbankNow}
                  disabled={qbankUpdating}
                >
                  {qbankUpdating ? "更新中…" : "现在更新"}
                </button>
              </span>
            )}
            <button type="button" className="btn btn-primary mobile-row-action" onClick={goPractice}>
              {picked.length ? `去练习（${picked.length}）` : "生成练习单"}
            </button>
            <button
              type="button"
              className="btn mobile-row-action"
              onClick={() => {
                if (picked.length === 0) {
                  toast("先在题目卡片上勾选要导出的题");
                  return;
                }
                setExportOpen(true);
              }}
            >
              导出选中（{picked.length}）
            </button>
          </div>
        </div>
      </div>

      {newQuestionsNotice && (
        <div className="bleed-inner" style={{ marginTop: 12 }}>
          <div
            className="notice notice-accent"
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              margin: 0,
            }}
          >
            <span>{newQuestionsNotice.message}</span>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={refreshAfterVersionNotice}
              disabled={refreshingBank || qbankUpdating}
            >
              {refreshingBank || qbankUpdating ? "更新中…" : "现在更新"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              onClick={() => setNewQuestionsNotice(null)}
            >
              稍后
            </button>
          </div>
        </div>
      )}

      <section className="page-sheet bank-sheet">
      <div className="bleed-inner bank-sheet-inner">
      <div className="layout-bank has-rail">
        <aside className="side bank-side" id="bank-side">
          <div className="side-tree-panel">
            {topics && (
              <ChapterTree
                chapters={topics.chapters}
                chapter={filters.chapter}
                section={filters.section}
                kp={filters.kp}
                levelMin={filters.level_min}
                levelMax={filters.level_max}
                onPickChapter={(ch) => patch({ chapter: ch, section: null, kp: null })}
                onPickSection={(sec) => patch({ section: sec, kp: null })}
                onPickKp={(k) => patch({ kp: k, section: null, chapter: null })}
                onPickLevel={(ch, lv, sec) => patch({
                  chapter: ch, section: sec || null, kp: null,
                  level_min: lv, level_max: lv,
                })}
              />
            )}
          </div>
          <div className="side-filter-panel">
            {topics && (
              <FilterBar
                value={filters}
                sources={topics.sources}
                onChange={(v) => patch(v)}
                onClose={() => {}}
              />
            )}
          </div>
          <div className="side-section">
            <div className="side-title">来源</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {[
                ["all", "全部"],
                ["official", "官方"],
                ["teacher", "老师给的"],
                ["student", "我导入的"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`chip ${originFilter === key ? "on" : ""}`}
                  aria-pressed={originFilter === key}
                  onClick={() => setOriginFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </aside>

        <section style={{ minWidth: 0 }}>
          {(filters.chapter || filters.section || filters.kp ||
            (filters.level_min !== null && filters.level_max !== null &&
             (filters.level_min > 0 || filters.level_max < 5))) && (
            <div className="scope-bar">
              <span className="dim xs">当前范围</span>
              {filters.chapter && (
                <span className="chip chip-static on">
                  {filters.chapter}
                  {filters.level_min !== null && filters.level_min === filters.level_max && ` · L${filters.level_min}`}
                  <button type="button" className="chip-x" onClick={() => patch({ chapter: null, section: null })}>×</button>
                </span>
              )}
              {filters.section && (
                <span className="chip chip-static on">
                  {filters.section}
                  <button type="button" className="chip-x" onClick={() => patch({ section: null })}>×</button>
                </span>
              )}
              {filters.kp && (
                <span className="chip chip-static on">
                  {filters.kp}
                  <button type="button" className="chip-x" onClick={() => patch({ kp: null })}>×</button>
                </span>
              )}
              {filters.level_min !== null && filters.level_max !== null &&
                (filters.level_min > 0 || filters.level_max < 5) && (
                <span className="chip chip-static on">
                  {filters.level_min === filters.level_max
                    ? `难度 L${filters.level_min}`
                    : `难度 L${filters.level_min}–L${filters.level_max}`}
                  <button type="button" className="chip-x" onClick={() => patch({ level_min: null, level_max: null })}>×</button>
                </span>
              )}
              <button type="button" className="btn btn-sm btn-quiet" onClick={() => patch({ chapter: null, section: null, kp: null, level_min: null, level_max: null })}>
                清空
              </button>
            </div>
          )}


          <div className="bank-toolbar">
            <input
              className="input"
              placeholder="搜题干、知识点、出处…"
              value={qInput}
              onChange={(e) => {
                const v = e.target.value;
                setQInput(v);
                window.clearTimeout(qTimer.current);
                qTimer.current = window.setTimeout(() => patch({ q: v }), 320);
              }}
            />
            <select className="select sel-sort" value={filters.sort} onChange={(e) => patch({ sort: e.target.value })}>
              <option value="created_at">按加入时间</option>
              <option value="level">按难度</option>
              <option value="my_wrong">我做错最多</option>
            </select>
            <select className="select sel-size" value={sizeNow} onChange={(e) => patch({ size: Number(e.target.value), page: 1 })}>
              {![20, 50, 100].includes(sizeNow) && <option value={sizeNow}>{sizeNow} / 页</option>}
              <option value={20}>20 / 页</option>
              <option value={50}>50 / 页</option>
              <option value={100}>100 / 页</option>
            </select>
          </div>

          <div className="bank-selection">
            <label className="write-row">
              <input
                type="checkbox"
                checked={allPagePicked}
                onChange={togglePagePicks}
                disabled={pageIds.length === 0}
              />
              全选本页
            </label>
            <span className="dim xs">已选 <span className="num">{picked.length}</span> 道</span>
            <button
              type="button"
              className="selection-clear"
              onClick={() => setPicked([])}
              disabled={picked.length === 0}
            >
              清空选择
            </button>
          </div>

          {topics && (
            <div className="bank-hist">
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 10 }}>
                <span className="side-title" style={{ margin: 0 }}>难度分布</span>
                <span className="dim xs">{scopeHist.label}</span>
                <span className="dim xs" style={{ marginLeft: "auto" }}>点一格即按该难度筛选</span>
              </div>
              <LevelHist
                hist={scopeHist.hist && scopeHist.hist.length ? scopeHist.hist : topics.level_hist}
                value={filters.level_min !== null ? [filters.level_min, filters.level_max] : null}
                onPick={onPickLevel}
              />
            </div>
          )}

          {err && (
            <div className="notice" style={{ marginTop: 16, borderLeftColor: "var(--bad)" }}>
              {err}
              <button type="button" className="btn btn-sm" style={{ marginLeft: 10 }} onClick={() => setReloadTick((n) => n + 1)}>
                重试
              </button>
            </div>
          )}
          {loading && (
            <div className="qlist qlist-skeleton" style={{ marginTop: 8 }} aria-label="题目加载中" aria-busy="true">
              {[0, 1, 2].map((item) => (
                <div className="skeleton-card" key={item}>
                  <div className="skeleton-meta">
                    <span className="skeleton-block skeleton-index" />
                    <span className="skeleton-block skeleton-short" />
                    <span className="skeleton-block skeleton-level" />
                  </div>
                  <span className="skeleton-block skeleton-line wide" />
                  <span className="skeleton-block skeleton-line" />
                  <span className="skeleton-block skeleton-line short" />
                  <span className="skeleton-block skeleton-foot" />
                </div>
              ))}
            </div>
          )}

          {!loading && data.items.length === 0 && !err && (
            <div className="empty empty-result">
              <span className="empty-search-icon" aria-hidden="true" />
              <div className="empty-result-title">没有符合当前条件的题目</div>
              <p>换个条件试试</p>
              <button type="button" className="btn" onClick={clearAllFilters}>清空全部筛选</button>
            </div>
          )}

          {!loading && data.items.length > 0 && visibleItems.length === 0 && !err && (
            <div className="empty empty-result">
              <div className="empty-result-title">这一页没有符合来源筛选的题</div>
              <p>切回“全部”或翻到其他页继续看</p>
              <button type="button" className="btn" onClick={() => setOriginFilter("all")}>
                查看全部来源
              </button>
            </div>
          )}

          {!loading && <div className="qlist" style={{ marginTop: 8 }}>
            {visibleItems.map((q) => (
              <div key={q.id} onMouseEnter={() => onHover(q)} style={{ position: "relative" }}>
                <QuestionCard
                  q={q}
                  picked={picked.includes(q.id)}
                  onPick={togglePick}
                  canHide={!!user}
                  onHide={hideOne}
                  canDelete={canDeleteQuestion(q)}
                  onDelete={deleteOne}
                  onOpen={() => {
                    const ids = (data.items || []).map((x) => x.id);
                    setPractice({ ids, index: Math.max(0, ids.indexOf(q.id)), source: "题库顺序" });
                    nav(`/practice/${q.id}`, { state: { from: "bank" } });
                  }}
                />
              </div>
            ))}
          </div>}

          {data.total > 0 && (
            <div className="pager">
              <button type="button" className="btn btn-sm" disabled={pageNow <= 1} onClick={() => patch({ page: pageNow - 1 })}>上一页</button>
              <button type="button" className="btn btn-sm" disabled={pageNow >= totalPages} onClick={() => patch({ page: pageNow + 1 })}>下一页</button>
              <span className="pager-info num">
                第 {pageNow} / {totalPages} 页 · 共 {data.total} 道
              </span>
            </div>
          )}
        </section>

        <aside style={{ position: "sticky", top: 96, alignSelf: "start" }} className="rail">
          <div className="label" style={{ marginBottom: 12 }}>速览</div>
          {!rail && <div className="dim sm">把鼠标移到题目上，这里显示它的知识点与出处。</div>}
          {rail && (
            <div>
              <div style={{ fontSize: 14, lineHeight: 1.85, color: "var(--ink)" }}>
                <Formula text={rail.stem} />
              </div>
              <QuestionImages qid={rail.id} enabled={rail.has_image} compact />
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
                <DifficultyBar level={rail.level} />
                <span className="tag">{rail.kp_main || "未打标"}</span>
              </div>
              {rail.source && <div className="dim xs" style={{ marginTop: 8 }}>{formatSource(rail.source)}</div>}
              <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
                <button
                  type="button" className="btn btn-sm"
                  onClick={() => openPractice(rail)}
                >
                  做这道
                </button>
                <button type="button" className="btn btn-sm btn-quiet" onClick={() => openRail(rail)}>看解析</button>
              </div>
            </div>
          )}
        </aside>
      </div>
      </div>
      </section>

      {solutionOpen && rail && (
        <SolutionModal
          qid={rail.id}
          onClose={closeRail}
          onOpenPractice={openPractice}
        />
      )}

      {deleteConfirm && (
        <Modal title="确认删除" onClose={() => setDeleteConfirm(null)} width={460}>
          <p className="sm" style={{ marginTop: 0, color: "var(--ink-2)" }}>
            {deleteConfirm.student
              ? "删除自己导入的题不会影响别人，删完这道题的相关记录也会一起清掉。"
              : deleteConfirm.type === "picked"
                ? `删除后学生看不到，可在运营页恢复。确定删除选中的 ${picked.length} 道题吗？`
                : "删除后学生看不到，可在运营页恢复。确定删除这道题吗？"}
          </p>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
            <button type="button" className="btn btn-quiet" onClick={() => setDeleteConfirm(null)}>
              取消
            </button>
            <button type="button" className="btn btn-bad" onClick={confirmDelete} disabled={deleting}>
              {deleting ? "正在删除…" : "确认删除"}
            </button>
          </div>
        </Modal>
      )}

      {qbankSwitchConfirm && (
        <Modal title="换班后更新题库" onClose={() => setQbankSwitchConfirm(false)} width={460}>
          <p className="sm" style={{ marginTop: 0, color: "var(--ink-2)" }}>
            你换了班级，本机的题库会先还原成标准版，再换成新班级老师的版本。继续吗？
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 18 }}>
            <button type="button" className="btn btn-quiet" onClick={() => setQbankSwitchConfirm(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={confirmQbankSwitch}>
              继续更新
            </button>
          </div>
        </Modal>
      )}

      <style>{`@media (max-width: 1359px) { .rail { display: none; } }`}</style>

      {exportOpen && (
        <ExportDialog
          ids={picked}
          defaultMode="paper"
          title="导出所选题目"
          onClose={() => setExportOpen(false)}
        />
      )}

    </div>
  );
}
