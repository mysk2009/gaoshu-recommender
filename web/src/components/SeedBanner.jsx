import React from "react";

const count = (n) => Number(n || 0).toLocaleString("zh-CN");

export function seedMessage(status) {
  if (!status || status.state !== "running") return "";
  const total = Number(status.total || 0);
  if (total > 0) {
    return `正在导入题库 ${count(status.done)} / ${count(total)} 道，请稍候…`;
  }
  return "正在准备导入题库，请稍候…";
}

function Progress({ status }) {
  const total = Number(status.total || 0);
  const done = Number(status.done || 0);
  const percent = total > 0 ? Math.min(100, Math.max(0, (done / total) * 100)) : 0;
  return (
    <span
      className="seed-progress"
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax={total || 0}
      aria-valuenow={done}
    >
      <i style={{ width: `${percent}%` }} />
    </span>
  );
}

export function SeedInline({ status }) {
  if (!status || status.state !== "running") return null;
  return (
    <div className="seed-inline" role="status" aria-live="polite">
      <span>{seedMessage(status)}</span>
      <Progress status={status} />
    </div>
  );
}

export default function SeedBanner({ status, onRetry, retrying = false }) {
  if (!status || !["running", "error"].includes(status.state)) return null;
  const failed = status.state === "error";
  return (
    <div className={`seed-banner${failed ? " seed-banner-error" : ""}`} role="status" aria-live="polite">
      <div className="seed-banner-inner">
        <span className="seed-banner-text">
          {failed ? (status.message || "题库导入失败") : seedMessage(status)}
        </span>
        {failed ? (
          <button type="button" className="btn btn-sm btn-bad" onClick={onRetry} disabled={retrying}>
            {retrying ? "正在重试…" : "重试导入"}
          </button>
        ) : (
          <Progress status={status} />
        )}
      </div>
    </div>
  );
}
