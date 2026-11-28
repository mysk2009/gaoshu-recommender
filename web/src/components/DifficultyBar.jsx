import React from "react";

/** 六格难度条：点亮格数对应 L0–L5（L0 也点亮第一格）。 */
export default function DifficultyBar({ level = 0, size = "", title }) {
  const n = Math.max(0, Math.min(5, Number(level) || 0));
  return (
    <span className={`diff ${size}`} title={title || `难度 L${n}`} aria-label={`难度 L${n}`}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= n ? "on" : ""} />
      ))}
    </span>
  );
}
