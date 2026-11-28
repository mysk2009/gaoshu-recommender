import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import * as api from "../lib/api";
import { setPractice } from "../lib/store";
import { useApp } from "../App";
import AuthExpiredNotice from "../components/AuthExpiredNotice";
import DropdownMenu from "../components/DropdownMenu";
import ExportDialog from "../components/ExportDialog";
import Modal from "../components/Modal";
import SolutionModal from "../components/SolutionModal";
import {
  EMPTY_TEXT,
  StudyItem,
  fetchAll,
} from "../components/StudyBook";

const BOOK_META = {
  wrong: {
    title: "错题本",
    description: "做错过的题都收在这里；订正后可移出，也可以勾选后集中练习。",
    label: "错题本",
  },
  favorite: {
    title: "收藏本",
    description: "这里是你从题卡右上角 ☆ 收藏的题目，适合回看和集中练习。",
    label: "收藏本",
  },
};

const LEVELS = [0, 1, 2, 3, 4, 5];
const SOURCE_OPTIONS = [
  ["kaoyan", "考研真题"],
  ["contest", "竞赛真题"],
];
const EMPTY_FILTERS = {
  levels: [],
  sources: [],
  kp: "",
  status: "all",
  sort: "recent",
};

const sourceGroup = (source) => {
  const value = String(source || "");
  if (value.startsWith("考研")) return "kaoyan";
  if (value.includes("竞赛")) return "contest";
  return "other";
};

const normalizeSearch = (value) => String(value || "")
  .toLocaleLowerCase("zh-CN")
  .replace(/\s+/g, " ")
  .trim();

function BatchRemoveDialog({
  kind, count, busy, error, onClose, onConfirm,
}) {
  const confirmRef = useRef(null);
  useEffect(() => {
    confirmRef.current?.focus();
  }, []);

  const isFavorite = kind === "favorite";
  return (
    <Modal
      title={isFavorite ? `取消收藏所选 ${count} 道题？` : `移除所选 ${count} 道题？`}
      onClose={busy ? () => {} : onClose}
      width={460}
    >
      <p className="books-confirm-copy">
        {isFavorite
          ? "取消后仍可在题卡右上角重新收藏；本操作不会删除作答数据。"
          : "移除后仍可从作答记录恢复；本操作不会删除作答数据。"}
      </p>
      {error && (
        <div className="notice books-confirm-error" role="alert">
          {error}
        </div>
      )}
      <div className="books-confirm-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          ref={confirmRef}
          type="button"
          className="btn btn-bad"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy
            ? (isFavorite ? "正在取消…" : "正在移除…")
            : (isFavorite ? "确认取消收藏" : "确认移除")}
        </button>
      </div>
    </Modal>
  );
}

function AddFavoriteDialog({ count, busy, error, onClose, onConfirm }) {
  const confirmRef = useRef(null);
  useEffect(() => {
    confirmRef.current?.focus();
  }, []);

  return (
    <Modal
      title={`把所选 ${count} 道加入收藏本？`}
      onClose={busy ? () => {} : onClose}
      width={460}
    >
      <p className="books-confirm-copy">
        错题本里仍会保留，不会移出。已收藏的题目会自动跳过。
      </p>
      {error && (
        <div className="notice books-confirm-error" role="alert">
          {error}
        </div>
      )}
      <div className="books-confirm-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          ref={confirmRef}
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? "正在加入…" : "确认加入收藏"}
        </button>
      </div>
    </Modal>
  );
}

export default function StudyBooks() {
  const { kind } = useParams();
  const nav = useNavigate();
  const { user, authExpired } = useApp();
  const validKind = kind === "wrong" || kind === "favorite";
  const meta = BOOK_META[kind] || null;
  const [data, setData] = useState({ total: 0, items: [] });
  const [selected, setSelected] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [solutionId, setSolutionId] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [removingId, setRemovingId] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [searchInput, setSearchInput] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchError, setBatchError] = useState("");
  const [favoriteOpen, setFavoriteOpen] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [favoriteError, setFavoriteError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    setSelected([]);
    setShowAll(false);
    setSolutionId("");
    setExportOpen(false);
    setError("");
    setRemovingId("");
    setFiltersOpen(false);
    setFilters({ ...EMPTY_FILTERS, levels: [], sources: [] });
    setSearchInput("");
    setSearchTerm("");
    setBatchOpen(false);
    setBatchBusy(false);
    setBatchError("");
    setFavoriteOpen(false);
    setFavoriteBusy(false);
    setFavoriteError("");
    setSuccessMsg("");
  }, [kind]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchTerm(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!successMsg) return undefined;
    const timer = window.setTimeout(() => setSuccessMsg(""), 3000);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  useEffect(() => {
    let alive = true;
    if (!user || !validKind) {
      setLoading(false);
      return () => { alive = false; };
    }

    const loader = kind === "wrong" ? api.wrongbook : api.favorites;
    setLoading(true);
    setError("");
    fetchAll((page, size) => loader(user.user_id, page, size))
      .then((result) => {
        if (!alive) return;
        setData(result);
        setSelected((ids) => ids.filter(
          (id) => result.items.some((item) => item.id === id),
        ));
      })
      .catch((err) => {
        if (alive) setError(err.message || "学习本读取失败。");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => { alive = false; };
  }, [kind, reloadKey, user, validKind]);

  const items = data.items || [];
  const kpOptions = useMemo(
    () => [...new Set(items.map((item) => item.kp_main).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "zh-CN")),
    [items],
  );

  const activeFilterCount = filters.levels.length
    + filters.sources.length
    + (filters.kp ? 1 : 0)
    + (kind === "wrong" && filters.status !== "all" ? 1 : 0);
  const searchActive = Boolean(searchTerm);
  const filterActive = activeFilterCount > 0 || searchActive;
  const clearAvailable = filterActive || Boolean(searchInput.trim());

  const filteredItems = useMemo(() => {
    const needle = normalizeSearch(searchTerm);
    const levelSet = new Set(filters.levels);
    const sourceSet = new Set(filters.sources);
    const result = items.filter((item) => {
      if (levelSet.size && !levelSet.has(Number(item.level))) return false;
      if (sourceSet.size && !sourceSet.has(sourceGroup(item.source))) return false;
      if (filters.kp && item.kp_main !== filters.kp) return false;
      if (kind === "wrong" && filters.status === "resolved" && !item.resolved) return false;
      if (kind === "wrong" && filters.status === "unresolved" && item.resolved) return false;
      if (needle && !normalizeSearch(item.preview).includes(needle)) return false;
      return true;
    });

    if (filters.sort === "level") {
      return [...result].sort((a, b) => (
        Number(a.level) - Number(b.level) || String(a.id).localeCompare(String(b.id))
      ));
    }
    if (kind === "wrong" && filters.sort === "wrong") {
      return [...result].sort((a, b) => (
        Number(b.wrong_count || 0) - Number(a.wrong_count || 0)
        || String(a.id).localeCompare(String(b.id))
      ));
    }
    return result;
  }, [items, kind, filters, searchTerm]);

  const shown = showAll ? filteredItems : filteredItems.slice(0, 5);
  const shownIds = shown.map((item) => item.id);
  const allShownSelected = shownIds.length > 0
    && shownIds.every((id) => selected.includes(id));
  const visibleIdSet = useMemo(
    () => new Set(filteredItems.map((item) => item.id)),
    [filteredItems],
  );
  const visibleSelected = selected.filter((id) => visibleIdSet.has(id));

  const updateFilters = (patch) => {
    setFilters((current) => ({ ...current, ...patch }));
    setShowAll(false);
  };

  const toggleFilterValue = (key, value) => {
    setFilters((current) => ({
      ...current,
      [key]: current[key].includes(value)
        ? current[key].filter((item) => item !== value)
        : [...current[key], value],
    }));
    setShowAll(false);
  };

  const clearFilters = () => {
    setFilters({ ...EMPTY_FILTERS, levels: [], sources: [] });
    setSearchInput("");
    setSearchTerm("");
    setShowAll(false);
  };

  const toggleSelected = (id) => {
    setSelected((ids) => (
      ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
    ));
  };

  const selectShown = (shouldSelect) => {
    setSelected((ids) => (
      shouldSelect
        ? [...new Set([...ids, ...shownIds])]
        : ids.filter((id) => !shownIds.includes(id))
    ));
  };

  const removeItem = async (id) => {
    if (!user) return;
    setRemovingId(id);
    setError("");
    try {
      if (kind === "wrong") {
        await api.dismissWrongbook(id, user.user_id);
      } else {
        await api.removeFavorite(id, user.user_id);
      }
      setData((current) => ({
        ...current,
        total: Math.max(0, Number(current.total || 0) - 1),
        items: current.items.filter((item) => item.id !== id),
      }));
      setSelected((ids) => ids.filter((item) => item !== id));
      setSuccessMsg(kind === "wrong" ? "已移出错题本" : "已取消收藏");
    } catch (err) {
      setError(err.message || (kind === "wrong"
        ? "移出错题本失败，请重试。"
        : "取消收藏失败，请重试。"));
    } finally {
      setRemovingId("");
    }
  };

  const addSingleFavorite = async (id) => {
    if (!user || kind !== "wrong") return;
    setError("");
    try {
      await api.addFavorite(id, user.user_id);
      setData((current) => ({
        ...current,
        items: current.items.map((item) => (
          item.id === id ? { ...item, favorited_at: new Date().toISOString() } : item
        )),
      }));
      setSuccessMsg("已加入收藏 1 道");
    } catch (err) {
      setError(err.message || "加入收藏失败，请重试。");
    }
  };

  const startPractice = () => {
    if (visibleSelected.length === 0) return;
    setPractice({
      ids: visibleSelected,
      index: 0,
      source: meta.label,
    });
    nav(`/practice/${visibleSelected[0]}`);
  };

  const openBatchDialog = () => {
    if (visibleSelected.length === 0) return;
    setBatchError("");
    setBatchOpen(true);
  };

  const openFavoriteDialog = () => {
    if (kind !== "wrong" || visibleSelected.length === 0) return;
    setFavoriteError("");
    setFavoriteOpen(true);
  };

  const confirmBatchAddFavorite = async () => {
    if (!user || kind !== "wrong" || visibleSelected.length === 0) return;
    const ids = [...visibleSelected];
    setFavoriteBusy(true);
    setFavoriteError("");
    try {
      const result = await api.addFavoritesBatch(ids, user.user_id);
      const added = Number(result.added || 0);
      const now = new Date().toISOString();
      const addedSet = new Set(ids);
      setData((current) => ({
        ...current,
        items: current.items.map((item) => (
          addedSet.has(item.id) && !item.favorited_at
            ? { ...item, favorited_at: now }
            : item
        )),
      }));
      setSelected([]);
      setFavoriteOpen(false);
      setSuccessMsg(`已加入收藏 ${added} 道`);
    } catch (err) {
      setFavoriteError(err.message || "加入收藏失败，请重试。");
    } finally {
      setFavoriteBusy(false);
    }
  };

  const confirmBatchRemove = async () => {
    if (!user || visibleSelected.length === 0) return;
    const ids = [...visibleSelected];
    setBatchBusy(true);
    setBatchError("");
    try {
      const result = kind === "wrong"
        ? await api.dismissWrongbookBatch(ids, user.user_id)
        : await api.removeFavoritesBatch(ids, user.user_id);
      const removed = Number(result.removed || 0);
      const gone = new Set(ids);
      setData((current) => ({
        ...current,
        total: Math.max(0, Number(current.total || 0) - removed),
        items: current.items.filter((item) => !gone.has(item.id)),
      }));
      setSelected((current) => current.filter((id) => !gone.has(id)));
      setBatchOpen(false);
      setSuccessMsg(
        kind === "wrong" ? `已移除 ${removed} 道` : `已取消收藏 ${removed} 道`,
      );
    } catch (err) {
      setBatchError(err.message || (kind === "wrong"
        ? "批量移除失败，请重试。"
        : "批量取消收藏失败，请重试。"));
    } finally {
      setBatchBusy(false);
    }
  };

  if (authExpired) {
    return <AuthExpiredNotice detail="这次登录已经过期，学习本不会继续显示旧数据。" />;
  }

  if (!user) {
    return (
      <div className="container-narrow books-page">
        <div className="study-empty">
          登录后才能查看自己的{meta?.title || "学习本"}。
          <Link to="/login" className="btn btn-sm" style={{ marginLeft: 12 }}>
            去登录
          </Link>
        </div>
      </div>
    );
  }

  if (!validKind) {
    return (
      <div className="container-narrow books-page">
        <div className="study-empty">
          这个学习本不存在。
          <Link to="/me" className="btn btn-sm" style={{ marginLeft: 12 }}>
            返回档案
          </Link>
        </div>
      </div>
    );
  }

  const emptyText = EMPTY_TEXT[kind];
  const batchLabel = kind === "wrong"
    ? `移除所选（${visibleSelected.length} 道）`
    : `取消收藏（${visibleSelected.length} 道）`;

  return (
    <div className="container-narrow books-page">
      <header className="books-head">
        <Link to="/me" className="books-back">← 返回档案</Link>
        <div className="books-heading">
          <div>
            <h1>{meta.title}</h1>
            <p>{meta.description}</p>
          </div>
          <span className="books-total num">
            {filterActive
              ? `筛选中 ${filteredItems.length} / 共 ${data.total} 道`
              : `${data.total} 道`}
          </span>
        </div>
      </header>

      <div className="books-toolbar" aria-label="学习本工具栏">
        <label className="write-row books-select-page">
          <input
            type="checkbox"
            checked={allShownSelected}
            disabled={shown.length === 0}
            onChange={() => selectShown(!allShownSelected)}
          />
          全选本页
        </label>
        <button
          type="button"
          className={`btn btn-sm books-filter-toggle ${filtersOpen ? "is-open" : ""}`}
          aria-expanded={filtersOpen}
          aria-controls="books-filter-panel"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          筛选
          {activeFilterCount > 0 && (
            <span className="books-filter-count"> ·{activeFilterCount}</span>
          )}
        </button>
        <label className="books-search">
          <input
            className="input"
            type="search"
            value={searchInput}
            placeholder="搜题干…"
            aria-label="搜题干"
            onChange={(event) => {
              setSearchInput(event.target.value);
              setShowAll(false);
            }}
          />
        </label>
        <span className="study-selected-count books-selection-summary">
          已选 <span className="num">{visibleSelected.length}</span> 道
          <span aria-hidden="true"> · </span>
          <button
            type="button"
            className="selection-clear"
            disabled={selected.length === 0}
            onClick={() => setSelected([])}
          >
            清空
          </button>
        </span>
        {filteredItems.length > 5 && (
          <button
            type="button"
            className="btn btn-sm books-more"
            aria-expanded={showAll}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? "收起" : "全部展开"}
          </button>
        )}
      </div>

      {filtersOpen && (
        <section id="books-filter-panel" className="books-filter-panel" aria-label="筛选条件">
          <div className="books-filter-row">
            <span className="books-filter-label">难度</span>
            <div className="books-filter-options" role="group" aria-label="难度">
              {LEVELS.map((level) => (
                <button
                  key={level}
                  type="button"
                  className={`chip books-filter-chip ${filters.levels.includes(level) ? "on" : ""}`}
                  aria-pressed={filters.levels.includes(level)}
                  onClick={() => toggleFilterValue("levels", level)}
                >
                  <span className="num">L{level}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="books-filter-row">
            <span className="books-filter-label">出处</span>
            <div className="books-filter-options" role="group" aria-label="出处">
              {SOURCE_OPTIONS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`chip books-filter-chip ${filters.sources.includes(value) ? "on" : ""}`}
                  aria-pressed={filters.sources.includes(value)}
                  onClick={() => toggleFilterValue("sources", value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="books-filter-row">
            <label className="books-filter-label" htmlFor="books-kp-filter">知识点</label>
            <select
              id="books-kp-filter"
              className="select books-filter-select"
              value={filters.kp}
              onChange={(event) => updateFilters({ kp: event.target.value })}
            >
              <option value="">全部知识点</option>
              {kpOptions.map((kp) => (
                <option key={kp} value={kp}>{kp}</option>
              ))}
            </select>
          </div>

          {kind === "wrong" && (
            <div className="books-filter-row">
              <span className="books-filter-label">错题本专属 · 状态</span>
              <div className="books-filter-options" role="group" aria-label="订正状态">
                {[
                  ["all", "全部"],
                  ["unresolved", "未订正"],
                  ["resolved", "已订正"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`chip books-filter-chip ${filters.status === value ? "on" : ""}`}
                    aria-pressed={filters.status === value}
                    onClick={() => updateFilters({ status: value })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="books-filter-row">
            <label className="books-filter-label" htmlFor="books-sort-filter">排序</label>
            <select
              id="books-sort-filter"
              className="select books-filter-select"
              value={filters.sort}
              onChange={(event) => updateFilters({ sort: event.target.value })}
            >
              <option value="recent">{kind === "wrong" ? "最近" : "最近收藏"}</option>
              <option value="level">难度从低到高</option>
              {kind === "wrong" && <option value="wrong">错次数从多到少</option>}
            </select>
          </div>

          <div className="books-filter-footer">
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              disabled={!clearAvailable}
              onClick={clearFilters}
            >
              清空筛选
            </button>
          </div>
        </section>
      )}

      <section className="books-list" aria-live="polite">
        {loading && <div className="study-state">正在读取{meta.title}…</div>}
        {!loading && error && (
          <div className="study-state study-error">
            <div>{error}</div>
            <button
              type="button"
              className="btn btn-sm"
              style={{ marginTop: 10 }}
              onClick={() => setReloadKey((value) => value + 1)}
            >
              重试
            </button>
          </div>
        )}
        {!loading && !error && items.length === 0 && (
          <div className="study-empty">{emptyText}</div>
        )}
        {!loading && !error && items.length > 0 && filteredItems.length === 0 && (
          <div className="study-empty books-filter-empty">
            <div>没有符合筛选条件的题</div>
            <button type="button" className="btn btn-sm" onClick={clearFilters}>
              清空筛选
            </button>
          </div>
        )}
        {!loading && !error && shown.map((item) => (
          <StudyItem
            key={item.id}
            item={item}
            kind={kind}
            selected={selected.includes(item.id)}
            onSelect={() => toggleSelected(item.id)}
            onOpen={() => setSolutionId(item.id)}
            onAddFavorite={() => addSingleFavorite(item.id)}
            onRemove={() => removeItem(item.id)}
            removing={removingId === item.id}
          />
        ))}
      </section>

      <div className="books-actionbar">
        <button
          type="button"
          className="btn btn-primary"
          disabled={visibleSelected.length === 0}
          onClick={startPractice}
        >
          开始练习（{visibleSelected.length} 道）
        </button>
        <DropdownMenu
          label={<>更多 <span aria-hidden="true">▾</span></>}
          ariaLabel="更多批量操作"
          className="books-more-actions"
          menuClassName="books-more-menu"
          items={[
            {
              key: "export",
              label: `导出所选（${visibleSelected.length} 道）`,
              disabled: visibleSelected.length === 0,
              onSelect: () => setExportOpen(true),
            },
            ...(kind === "wrong" ? [{
              key: "favorite",
              label: `加入收藏（${visibleSelected.length} 道）`,
              disabled: visibleSelected.length === 0,
              onSelect: openFavoriteDialog,
            }] : []),
            {
              key: "remove",
              label: batchLabel,
              disabled: visibleSelected.length === 0,
              danger: kind === "wrong",
              onSelect: openBatchDialog,
            },
          ]}
        />
      </div>

      {solutionId && (
        <SolutionModal qid={solutionId} onClose={() => setSolutionId("")} />
      )}

      {exportOpen && visibleSelected.length > 0 && (
        <ExportDialog
          ids={visibleSelected}
          userId={user.user_id}
          title={`导出所选（${visibleSelected.length} 道）`}
          onClose={() => setExportOpen(false)}
          defaultMode="both"
        />
      )}

      {batchOpen && visibleSelected.length > 0 && (
        <BatchRemoveDialog
          kind={kind}
          count={visibleSelected.length}
          busy={batchBusy}
          error={batchError}
          onClose={() => {
            if (!batchBusy) setBatchOpen(false);
          }}
          onConfirm={confirmBatchRemove}
        />
      )}

      {favoriteOpen && kind === "wrong" && visibleSelected.length > 0 && (
        <AddFavoriteDialog
          count={visibleSelected.length}
          busy={favoriteBusy}
          error={favoriteError}
          onClose={() => {
            if (!favoriteBusy) setFavoriteOpen(false);
          }}
          onConfirm={confirmBatchAddFavorite}
        />
      )}

      {successMsg && (
        <div className="toast books-success-toast" role="status">{successMsg}</div>
      )}
    </div>
  );
}
