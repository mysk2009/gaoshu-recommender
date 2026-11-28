import React from "react";

/** L0–L5 难度直方图：六根柱都在（0 也要画），点一格即按该难度筛选，再点取消。 */
export default function LevelHist({ hist = [], value, onPick }) {
  const max = Math.max(1, ...hist.map((h) => h.count));
  return (
    <div className="hist" role="group" aria-label="难度分布">
      {[0, 1, 2, 3, 4, 5].map((lv) => {
        const item = hist.find((h) => h.level === lv) || { level: lv, count: 0 };
        const h = Math.max(4, Math.round((item.count / max) * 56));
        const on = value && value[0] === lv && value[1] === lv;
        return (
          <button
            key={lv}
            type="button"
            className={`hist-col ${on ? "on" : ""}`}
            onClick={() => onPick(on ? null : [lv, lv])}
            title={`L${lv} · ${item.count} 道`}
          >
            <span className="hist-count">{item.count}</span>
            <i className="hist-bar" style={{ height: h }} />
            <span className="hist-lv">L{lv}</span>
          </button>
        );
      })}
    </div>
  );
}
