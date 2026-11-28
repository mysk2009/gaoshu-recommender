import React from "react";

const TYPES = [
  ["single", "选择题"],
  ["blank", "填空题"],
  ["calc", "计算题"],
  ["proof", "证明题"],
];

const SOURCE_LABELS = {
  kaoyan: "考研真题（1987–2025）",
  contest: "竞赛真题（第 9–16 届）",
  other: "其他来源",
};

export default function FilterBar({ value, sources = [], onChange, onClose }) {
  const set = (patch) => onChange({ ...value, ...patch, page: 1 });
  const lo = value.level_min ?? 0;
  const hi = value.level_max ?? 5;

  return (
    <div>
      <div className="side-section">
        <div className="side-title" style={{ display: "flex", justifyContent: "space-between" }}>
          <span>难度</span>
          <span className="num" style={{ letterSpacing: 0, textTransform: "none" }}>
            L{lo} – L{hi}
          </span>
        </div>
        <label className="dim xs" htmlFor="lv-lo">最低</label>
        <input
          id="lv-lo" type="range" min={0} max={5} step={1} value={lo}
          style={{ width: "100%", accentColor: "var(--accent)" }}
          onChange={(e) => {
            const v = Number(e.target.value);
            set({ level_min: v, level_max: Math.max(v, hi) });
          }}
        />
        <label className="dim xs" htmlFor="lv-hi">最高</label>
        <input
          id="lv-hi" type="range" min={0} max={5} step={1} value={hi}
          style={{ width: "100%", accentColor: "var(--accent)" }}
          onChange={(e) => {
            const v = Number(e.target.value);
            set({ level_max: v, level_min: Math.min(v, lo) });
          }}
        />
        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
          <button type="button" className="btn btn-sm btn-quiet" onClick={() => set({ level_min: null, level_max: null })}>
            清除难度
          </button>
        </div>
      </div>

      <div className="side-section">
        <div className="side-title">题型</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {TYPES.map(([k, label]) => (
            <button
              key={k} type="button"
              className={`chip ${value.type === k ? "on" : ""}`}
              onClick={() => set({ type: value.type === k ? null : k })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="side-section">
        <div className="side-title">出处</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {(sources || []).map((s) => (
            <button
              key={s.key} type="button"
              className={`tree-child ${value.src === s.key ? "on" : ""}`}
              onClick={() => set({ src: value.src === s.key ? null : s.key })}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {s.label || SOURCE_LABELS[s.key]}
              </span>
              <span className="tree-count">{s.count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="side-section">
        <button type="button" className="btn btn-block" onClick={onClose} style={{ display: "none" }}>关闭</button>
        <button
          type="button" className="btn btn-sm btn-quiet btn-block"
          onClick={() => onChange({
            chapter: null, section: null, kp: null, level_min: null, level_max: null,
            src: null, type: null, q: "", sort: "created_at", page: 1,
          })}
        >
          清空全部筛选
        </button>
      </div>
    </div>
  );
}
