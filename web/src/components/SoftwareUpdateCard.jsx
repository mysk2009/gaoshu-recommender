import React, { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../lib/api";

const BUSY_STATES = new Set([
  "checking",
  "downloading",
  "verifying",
  "backing_up",
  "replacing",
]);

function statusText(status) {
  const state = status?.state || "idle";
  const version = status?.availableVersion || "";
  if (state === "checking") return "正在检查软件更新…";
  if (state === "available") return `有新版本 ${version}`;
  if (state === "downloading") return `正在更新 ${Number(status?.progress || 0)}%`;
  if (state === "verifying") return "正在校验下载文件…";
  if (state === "backing_up") return "正在备份当前版本…";
  if (state === "replacing") return "正在替换应用文件…";
  if (state === "updated") return "已是最新版本";
  if (state === "up_to_date") return "已是最新版本";
  if (state === "offline") return "当前离线，已跳过更新检查";
  if (state === "failed_rolled_back") return "更新失败，已自动回滚";
  if (state === "rollback_failed") return "更新失败，需要查看日志";
  if (state === "failed") return "更新失败，原版本未改动";
  if (state === "interrupted") return "上次更新中断，可以重新检查";
  if (state === "not_configured") return "未配置软件更新地址";
  return status?.message || "尚未检查更新";
}

export default function SoftwareUpdateCard({ onToast }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const timerRef = useRef(0);
  const aliveRef = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await api.appUpdateStatus();
      if (!aliveRef.current) return;
      setStatus(next);
      setLoadError("");
      return next;
    } catch (error) {
      if (aliveRef.current) setLoadError("更新服务暂时不可用");
      return null;
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    refresh();
    return () => {
      aliveRef.current = false;
      window.clearTimeout(timerRef.current);
    };
  }, [refresh]);

  useEffect(() => {
    window.clearTimeout(timerRef.current);
    if (!BUSY_STATES.has(status?.state)) return undefined;
    timerRef.current = window.setTimeout(async () => {
      const next = await refresh();
      if (next && next.currentVersion !== status.currentVersion) {
        onToast?.(`软件已更新到 ${next.currentVersion}`);
      }
    }, 700);
    return () => window.clearTimeout(timerRef.current);
  }, [onToast, refresh, status]);

  const start = async (apply) => {
    if (busy) return;
    setBusy(true);
    try {
      const next = apply ? await api.applyAppUpdate() : await api.checkAppUpdate();
      setStatus(next);
      setLoadError("");
      if (next?.state === "offer" || next?.state === "not_configured") {
        onToast?.(next.message);
      }
    } catch (error) {
      onToast?.(error?.message || "检查更新失败");
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const state = status?.state || "idle";
  const disabled = busy || BUSY_STATES.has(state);
  const canApply = state === "available" && Boolean(status?.availableVersion);
  const percent = Math.max(0, Math.min(100, Number(status?.progress || 0)));

  return (
    <section className="software-update-card" aria-live="polite">
      <div className="software-update-head">
        <div>
          <strong>软件更新</strong>
          <div className="xs dim">
            当前版本 {status?.currentVersion || (loadError ? "读取失败" : "读取中…")}
            {status?.availableVersion ? ` · 新版本 ${status.availableVersion}` : ""}
          </div>
        </div>
        <span className={`software-update-dot is-${state}`} aria-hidden="true" />
      </div>
      <div className="software-update-status">{statusText(status)}</div>
      {["downloading", "verifying", "backing_up", "replacing"].includes(state) && (
        <div className="software-update-progress" role="progressbar" aria-valuenow={percent}>
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
      {loadError && <div className="notice notice-warn">{loadError}</div>}
      {status?.error && ["failed", "failed_rolled_back", "rollback_failed"].includes(state) && (
        <details className="software-update-error">
          <summary>查看原因</summary>
          <div className="xs">{status.error}</div>
        </details>
      )}
      <div className="software-update-actions">
        {canApply ? (
          <>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => start(true)} disabled={disabled}>
              下载并更新
            </button>
            <button type="button" className="btn btn-quiet btn-sm" onClick={refresh} disabled={disabled}>
              稍后
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => start(false)} disabled={disabled}>
            {state === "checking" ? "正在检查…" : state === "interrupted" ? "重新检查" : "检查软件更新"}
          </button>
        )}
      </div>
    </section>
  );
}
