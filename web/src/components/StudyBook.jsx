import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as api from "../lib/api";
import { formatSource } from "../lib/source";
import { setPractice } from "../lib/store";
import DropdownMenu from "./DropdownMenu";
import ExportDialog from "./ExportDialog";
import Formula, { stripImagePlaceholders } from "./Formula";
import SolutionModal from "./SolutionModal";

export const EMPTY_TEXT = {
  wrong: "还没有错题。做错了才会进这里。",
  favorite: "还没收藏。题卡右上角的 ☆ 点一下就能收藏。",
};

function monthDay(value) {
  const match = String(value || "").match(/^\d{4}-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}` : "未知";
}

export async function fetchAll(loader) {
  const items = [];
  let total = 0;
  let page = 1;
  do {
    const result = await loader(page, 200);
    total = Number(result.total || 0);
    items.push(...(result.items || []));
    page += 1;
  } while (items.length < total);
  return { total, items };
}

export function StudyItem({
  item, kind, selected, onSelect, onOpen, onAddFavorite, onRemove, removing,
}) {
  const previewRef = useRef(null);
  const [previewTruncated, setPreviewTruncated] = useState(false);
  const meta = [
    item.kp_main,
    item.source ? formatSource(item.source) : "",
    kind === "wrong"
      ? `错 ${Number(item.wrong_count || 0)} 次`
      : `收藏于 ${monthDay(item.favorited_at)}`,
  ].filter(Boolean);

  useLayoutEffect(() => {
    const preview = previewRef.current;
    if (!preview) return undefined;

    const updateTruncation = () => {
      setPreviewTruncated(preview.scrollHeight > preview.clientHeight + 1);
    };
    updateTruncation();

    const observer = new ResizeObserver(updateTruncation);
    observer.observe(preview);
    if (preview.firstElementChild) observer.observe(preview.firstElementChild);
    document.fonts?.ready.then(updateTruncation).catch(() => {});

    return () => observer.disconnect();
  }, [item.id, item.stem, item.preview]);

  return (
    <article
      className={`study-item ${selected ? "is-selected" : ""}`}
      tabIndex={0}
      aria-label={`打开题目 ${item.id} 的解析`}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <label className="study-item-check" onClick={(event) => event.stopPropagation()}>
        <input
          type="checkbox"
          checked={selected}
          onChange={onSelect}
          aria-label={`选择题目 ${item.id}`}
        />
      </label>
      <div className="study-item-main">
        <div className="study-preview-row">
          <div
            ref={previewRef}
            className={`study-preview ${previewTruncated ? "is-truncated" : ""}`}
          >
            <Formula
              className="study-formula"
              text={stripImagePlaceholders(item.stem || item.preview || "")}
            />
          </div>
          {kind === "wrong" && item.resolved && (
            <span className="study-resolved">已订正</span>
          )}
        </div>
        <div className="study-meta">
          <span className="study-level">L{Number(item.level) || 0}</span>
          <span className="study-meta-text">{meta.join(" · ")}</span>
          <div className="study-item-actions">
            <DropdownMenu
              label="⋯"
              ariaLabel={`更多操作：题目 ${item.id}`}
              triggerClassName="study-item-more"
              menuClassName="study-item-menu"
              stopPropagation
              items={[
                { label: "看解析", onSelect: onOpen },
                ...(kind === "wrong" && onAddFavorite ? [{
                  label: item.favorited_at ? "已在收藏本" : "加入收藏",
                  disabled: Boolean(item.favorited_at),
                  onSelect: onAddFavorite,
                }] : []),
                ...(kind === "wrong" && onRemove ? [{
                  label: removing ? "移出中…" : "移出",
                  disabled: removing,
                  danger: true,
                  onSelect: onRemove,
                }] : []),
                ...(kind === "favorite" && onRemove ? [{
                  label: "取消收藏",
                  disabled: removing,
                  danger: true,
                  onSelect: onRemove,
                }] : []),
              ]}
            />
          </div>
        </div>
      </div>
    </article>
  );
}

function StudyPanel({
  id, title, kind, data, selected = [], onToggle, onSelectPage, onClear,
  onOpen, onAddFavorite, onRemove, removingId, onStart, onExport, loading, error,
}) {
  const [expanded, setExpanded] = useState(false);
  const items = data.items || [];
  const shown = expanded ? items : items.slice(0, 5);
  const shownIds = shown.map((item) => item.id);
  const allShownSelected = shownIds.length > 0 && shownIds.every((id) => selected.includes(id));
  const actionsDisabled = selected.length === 0;

  return (
    <section id={id} role="tabpanel" className={`book-panel study-panel study-panel-${kind}`}>
      <div className="study-panel-head">
        <div className="study-panel-title">
          <h2>{title}</h2>
          <span className="study-count">({data.total || 0})</span>
        </div>
        <span className="dim xs">
          本页 {shown.length} / {items.length}
        </span>
      </div>

      <div className="study-toolbar">
        <label className="write-row">
          <input
            type="checkbox"
            checked={allShownSelected}
            disabled={shown.length === 0}
            onChange={() => onSelectPage(shownIds, !allShownSelected)}
          />
          全选本页
        </label>
        <span className="study-selected-count books-selection-summary">
          已选 <span className="num">{selected.length}</span> 道
          <span aria-hidden="true"> · </span>
          <button
            type="button"
            className="selection-clear"
            disabled={selected.length === 0}
            onClick={onClear}
          >
            清空
          </button>
        </span>
      </div>

      {loading && <div className="dim sm study-state">加载中…</div>}
      {!loading && error && <div className="study-state study-error">{error}</div>}
      {!loading && !error && items.length === 0 && (
        <div className="study-empty">{EMPTY_TEXT[kind]}</div>
      )}

      {!loading && !error && shown.map((item) => (
        <StudyItem
          key={item.id}
          item={item}
          kind={kind}
          selected={selected.includes(item.id)}
          onSelect={() => onToggle(item.id)}
          onOpen={() => onOpen(item.id)}
          onAddFavorite={onAddFavorite ? () => onAddFavorite(item.id) : undefined}
          onRemove={onRemove ? () => onRemove(item.id) : undefined}
          removing={removingId === item.id}
        />
      ))}

      {!loading && !error && items.length > 5 && (
        <div className="study-footer">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "收起" : "全部展开"}
          </button>
        </div>
      )}

      <div className="study-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={actionsDisabled}
          onClick={onStart}
        >
          开始练习（{selected.length} 道）
        </button>
        <DropdownMenu
          label={<>更多 <span aria-hidden="true">▾</span></>}
          ariaLabel="更多批量操作"
          className="books-more-actions"
          menuClassName="books-more-menu"
          items={[{
            label: `导出所选（${selected.length} 道）`,
            disabled: actionsDisabled,
            onSelect: onExport,
          }]}
        />
      </div>
    </section>
  );
}

export default function StudyBook({ userId }) {
  const nav = useNavigate();
  const [wrongbook, setWrongbook] = useState({ total: 0, items: [] });
  const [favorites, setFavorites] = useState({ total: 0, items: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeBook, setActiveBook] = useState(null);
  const [selectedWrong, setSelectedWrong] = useState([]);
  const [selectedFavorites, setSelectedFavorites] = useState([]);
  const [solutionId, setSolutionId] = useState("");
  const [exporting, setExporting] = useState(null);
  const [removingWrongId, setRemovingWrongId] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    Promise.all([
      fetchAll((page, size) => api.wrongbook(userId, page, size)),
      fetchAll((page, size) => api.favorites(userId, page, size)),
    ])
      .then(([wrong, favorite]) => {
        if (!alive) return;
        setWrongbook(wrong);
        setFavorites(favorite);
        setSelectedWrong((ids) => ids.filter((id) => wrong.items.some((item) => item.id === id)));
        setSelectedFavorites((ids) => ids.filter((id) => favorite.items.some((item) => item.id === id)));
      })
      .catch((err) => {
        if (alive) setError(err.message || "学习本读取失败。");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [userId]);

  const toggleWrong = (id) => {
    setSelectedWrong((ids) => (
      ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
    ));
  };

  const toggleFavorite = (id) => {
    setSelectedFavorites((ids) => (
      ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
    ));
  };

  const removeWrong = async (id) => {
    setRemovingWrongId(id);
    setError("");
    try {
      await api.dismissWrongbook(id, userId);
      setWrongbook((current) => ({
        ...current,
        total: Math.max(0, Number(current.total || 0) - 1),
        items: current.items.filter((item) => item.id !== id),
      }));
      setSelectedWrong((ids) => ids.filter((item) => item !== id));
    } catch (err) {
      setError(err.message || "移出错题本失败。");
    } finally {
      setRemovingWrongId("");
    }
  };

  const addWrongFavorite = async (id) => {
    setError("");
    try {
      await api.addFavorite(id, userId);
      setWrongbook((current) => ({
        ...current,
        items: current.items.map((item) => (
          item.id === id ? { ...item, favorited_at: new Date().toISOString() } : item
        )),
      }));
    } catch (err) {
      setError(err.message || "加入收藏失败。");
    }
  };

  const selectWrongPage = (ids, shouldSelect) => {
    setSelectedWrong((current) => (
      shouldSelect
        ? [...new Set([...current, ...ids])]
        : current.filter((id) => !ids.includes(id))
    ));
  };

  const selectFavoritePage = (ids, shouldSelect) => {
    setSelectedFavorites((current) => (
      shouldSelect
        ? [...new Set([...current, ...ids])]
        : current.filter((id) => !ids.includes(id))
    ));
  };

  const labels = { wrong: "错题本", favorite: "收藏本" };
  const activeSelected = activeBook === "wrong" ? selectedWrong : selectedFavorites;

  const startPractice = () => {
    if (activeSelected.length === 0) return;
    setPractice({
      ids: activeSelected,
      index: 0,
      source: labels[activeBook],
    });
    nav(`/practice/${activeSelected[0]}`);
  };

  const openExport = () => {
    if (activeSelected.length > 0) setExporting(activeBook);
  };

  const setBook = (kind) => {
    setActiveBook((current) => (current === kind ? null : kind));
  };

  const exportIds = exporting === "wrong"
    ? selectedWrong
    : selectedFavorites;

  return (
    <>
      <div className="book-tabs" role="tablist" aria-label="错题本与收藏本">
        <button
          type="button"
          role="tab"
          className={`book-tab ${activeBook === "wrong" ? "on" : ""}`}
          aria-selected={activeBook === "wrong"}
          aria-expanded={activeBook === "wrong"}
          aria-controls="book-panel-wrong"
          onClick={() => setBook("wrong")}
        >
          错题本 <span className="book-tab-count">({wrongbook.total || 0})</span>
        </button>
        <button
          type="button"
          role="tab"
          className={`book-tab ${activeBook === "favorite" ? "on" : ""}`}
          aria-selected={activeBook === "favorite"}
          aria-expanded={activeBook === "favorite"}
          aria-controls="book-panel-favorite"
          onClick={() => setBook("favorite")}
        >
          收藏本 <span className="book-tab-count">({favorites.total || 0})</span>
        </button>
      </div>

      {activeBook === "wrong" && (
        <StudyPanel
          id="book-panel-wrong"
          title="错题本"
          kind="wrong"
          data={wrongbook}
          selected={selectedWrong}
          onToggle={toggleWrong}
          onSelectPage={selectWrongPage}
          onClear={() => setSelectedWrong([])}
          onOpen={setSolutionId}
          onAddFavorite={addWrongFavorite}
          onRemove={removeWrong}
          removingId={removingWrongId}
          onStart={startPractice}
          onExport={openExport}
          loading={loading}
          error={error}
        />
      )}
      {activeBook === "favorite" && (
        <StudyPanel
          id="book-panel-favorite"
          title="收藏本"
          kind="favorite"
          data={favorites}
          selected={selectedFavorites}
          onToggle={toggleFavorite}
          onSelectPage={selectFavoritePage}
          onClear={() => setSelectedFavorites([])}
          onOpen={setSolutionId}
          onStart={startPractice}
          onExport={openExport}
          loading={loading}
          error={error}
        />
      )}

      {solutionId && (
        <SolutionModal qid={solutionId} onClose={() => setSolutionId("")} />
      )}

      {exporting && exportIds.length > 0 && (
        <ExportDialog
          ids={exportIds}
          userId={userId}
          title={`导出所选（${exportIds.length} 道）`}
          onClose={() => setExporting(null)}
          defaultMode="both"
        />
      )}
    </>
  );
}
