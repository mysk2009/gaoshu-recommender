import React from "react";

const ERRORS = [
  ["不会", "不会"],
  ["算错", "算错"],
  ["看错题", "看错题"],
  ["没时间", "没时间"],
];

/** 判对错：计算/证明题学生自己对答案后点。做错了必须选错因才允许继续。 */
export default function AttemptBar({ result, errorType, onResult, onError, disabled }) {
  return (
    <div>
      <div className="verdict">
        <button
          type="button"
          className={`btn ${result === "right" ? "btn-ok" : ""}`}
          onClick={() => onResult("right")}
          disabled={disabled}
        >
          做对了
        </button>
        <button
          type="button"
          className={`btn ${result === "wrong" ? "btn-bad" : ""}`}
          onClick={() => onResult("wrong")}
          disabled={disabled}
        >
          做错了
        </button>
      </div>

      {result === "wrong" && (
        <div style={{ marginTop: 16 }}>
          <div className="side-title">错在哪（必须选一个）</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {ERRORS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`chip ${errorType === k ? "on" : ""}`}
                onClick={() => onError(k)}
              >
                {label}
              </button>
            ))}
          </div>
          {!errorType && <div className="dim xs" style={{ marginTop: 8 }}>选一个错因，档案才算得准。</div>}
        </div>
      )}
    </div>
  );
}
