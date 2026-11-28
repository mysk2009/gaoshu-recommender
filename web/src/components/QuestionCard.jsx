import React, { useEffect, useRef, useState } from "react";
import Formula from "./Formula";
import QuestionImages from "./QuestionImages";
import FavoriteButton from "./FavoriteButton";
import { formatSource } from "../lib/source";

const STATUS_TEXT = { untouched: "没做过", right: "做过·对", wrong: "做错过" };
const TYPE_TEXT = { single: "选择题", blank: "填空题", calc: "计算题", proof: "证明题" };

export default function QuestionCard({
  q, selected, onSelect, onOpen, onHide, canHide, picked, onPick,
  canDelete, onDelete,
}) {
  const stemRef = useRef(null);
  const lastStemScroll = useRef(0);
  const [isStemOverflowing, setIsStemOverflowing] = useState(false);
  const level = Math.max(0, Math.min(5, Number(q.level) || 0));
  const originLabel = q.origin === "student"
    ? "我导入的"
    : q.origin === "teacher" ? "老师给的" : "";

  useEffect(() => {
    const stem = stemRef.current;
    if (!stem) return undefined;

    const updateOverflow = () => {
      const next = stem.scrollHeight > stem.clientHeight;
      setIsStemOverflowing((current) => current === next ? current : next);
    };

    updateOverflow();
    const frame = requestAnimationFrame(updateOverflow);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateOverflow);
    observer?.observe(stem);

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [q.stem]);

  const handleStemClick = (event) => {
    if (Date.now() - lastStemScroll.current < 250) event.stopPropagation();
  };

  return (
    <article
      className={`qcard ${picked ? "is-sel" : ""}`}
      data-sound="open"
      onClick={onOpen}
      style={{ "--lv": level, "--rail": `var(--level-${level})`, cursor: "pointer" }}
    >
      <div className="qcard-head">
        <span className={`state-dot ${q.my_status === "right" ? "right" : q.my_status === "wrong" ? "wrong" : ""}`}>
          <i />
          {STATUS_TEXT[q.my_status] || "没做过"}
        </span>
        <span className="qcard-level" aria-label={`难度 L${level}`}>
          <span className="level-num">L{level}</span>
          <span className="level-pips" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((item) => (
              <i key={item} className={item <= level ? "on" : ""} />
            ))}
          </span>
        </span>
        <span className="qcard-code" aria-label={`Level ${level}, question ${q.id}`}>
          <span>#{String(q.id ?? "").slice(-4)}</span>
        </span>
        <FavoriteButton
          questionId={q.id}
          initialFavorited={q.is_favorite}
          className="qcard-favorite"
        />
      </div>

      <div className="qcard-actions" onClick={(event) => event.stopPropagation()}>
          {onPick && (
            <label className="write-row qcard-pick">
              <input type="checkbox" checked={!!picked} onChange={() => onPick(q.id)} />
              加入练习单
            </label>
          )}
          <button type="button" className="btn btn-sm qcard-open" data-sound="open" onClick={onOpen}>
            打开
          </button>
          {canHide && (
            <button type="button" className="btn btn-sm btn-quiet" onClick={() => onHide(q.id)}>
              折叠
            </button>
          )}
          {canDelete && (
            <button type="button" className="btn btn-sm btn-bad qcard-danger" onClick={() => onDelete(q.id)}>
              删除
            </button>
          )}
      </div>

      <div
        ref={stemRef}
        className={`qcard-stem ${isStemOverflowing ? "is-overflowing" : ""}`}
        onScroll={() => { lastStemScroll.current = Date.now(); }}
        onClick={handleStemClick}
      >
        <Formula text={q.stem} />
      </div>
      <QuestionImages qid={q.id} enabled={q.has_image} compact />

      <div className="qcard-foot">
        <span className="tag qcard-kp">{q.kp_main || "未打标"}</span>
        <span className="qcard-meta-sep" aria-hidden="true">·</span>
        <span className="tag qcard-type">{TYPE_TEXT[q.type] || "计算题"}</span>
        {q.level_fit !== null && q.level_fit !== undefined && Math.abs((q.level_fit || 0) - (q.level || 0)) >= 1 && (
          <>
            <span className="qcard-meta-sep" aria-hidden="true">·</span>
            <span className="dim xs">实测{(q.level_fit || 0) > (q.level || 0) ? "偏难" : "偏易"}</span>
          </>
        )}
        {q.source && (
          <>
            <span className="qcard-meta-sep" aria-hidden="true">·</span>
            <span className="tag qcard-source">{formatSource(q.source)}</span>
          </>
        )}
        {originLabel && (
          <>
            <span className="qcard-meta-sep" aria-hidden="true">·</span>
            <span
              className="tag qcard-source"
              style={q.origin === "student"
                ? { color: "var(--accent)", borderColor: "var(--accent)" }
                : undefined}
            >
              {originLabel}
            </span>
          </>
        )}
      </div>
    </article>
  );
}
