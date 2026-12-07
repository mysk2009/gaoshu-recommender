import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./api";

export const APP_UPDATE_BUSY_STATES = new Set([
  "checking",
  "downloading",
  "verifying",
  "backing_up",
  "replacing",
]);

export const APP_UPDATE_SUCCESS_STATES = new Set(["updated", "up_to_date"]);
export const APP_UPDATE_FAILURE_STATES = new Set([
  "failed",
  "failed_rolled_back",
  "rollback_failed",
  "interrupted",
  "offline",
  "not_configured",
]);

export const APP_UPDATE_POLL_MS = 700;

function failureDetail(status) {
  const detail = status?.error || status?.message || "";
  return detail ? `：${detail}` : "";
}

export function appUpdateSummary(status) {
  if (!status) return "";
  const state = status.state || "idle";
  const version = status.availableVersion || "";
  if (state === "checking") return "";
  if (state === "available") return `软件：发现新版本 ${version}，正在更新…`;
  if (state === "downloading") return `软件：正在下载更新 ${Number(status.progress || 0)}%`;
  if (state === "verifying") return "软件：正在校验下载文件…";
  if (state === "backing_up") return "软件：正在备份当前版本…";
  if (state === "replacing") return "软件：正在替换应用文件…";
  if (state === "busy") return "软件：更新服务正忙，请稍后重试";
  if (state === "unknown") return "软件：暂时无法读取更新状态，请稍后重试";
  if (state === "updated") return "软件：更新完成，正在刷新页面…";
  if (state === "up_to_date") return "软件：已是最新";
  if (state === "failed_rolled_back") return `软件：更新失败，已自动回滚${failureDetail(status)}`;
  if (state === "rollback_failed") return `软件：更新失败，需要查看日志${failureDetail(status)}`;
  if (state === "failed") return `软件：检查或更新失败${failureDetail(status)}`;
  if (state === "interrupted") return `软件：上次更新中断，可以重新检查${failureDetail(status)}`;
  if (state === "offline") return `软件：网络不可用，已跳过更新${failureDetail(status)}`;
  if (state === "not_configured") return `软件：未配置软件更新地址${failureDetail(status)}`;
  return status.message || `软件：更新未完成${failureDetail(status)}`;
}

function failedStatus(message, error = "") {
  return { state: "failed", message, error };
}

/**
 * Shared software-update state machine.
 *
 * The settings card uses check/apply separately to preserve its existing UX.
 * The home page uses checkAndApply to run the same flow through to a terminal
 * state without maintaining a second polling implementation.
 */
export function useAppUpdate({ onToast } = {}) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const timerRef = useRef(0);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const statusRef = useRef(null);
  const toastRef = useRef(onToast);
  const waitersRef = useRef(new Set());

  toastRef.current = onToast;

  const settleWaiters = useCallback((next) => {
    for (const waiter of Array.from(waitersRef.current)) {
      waitersRef.current.delete(waiter);
      waiter(next);
    }
  }, []);

  const commit = useCallback((next) => {
    statusRef.current = next;
    setStatus(next);
    if (!APP_UPDATE_BUSY_STATES.has(next?.state)) settleWaiters(next);
    return next;
  }, [settleWaiters]);

  const refresh = useCallback(async () => {
    try {
      const next = await api.appUpdateStatus();
      if (!aliveRef.current) return null;
      commit(next);
      setLoadError("");
      return next;
    } catch (error) {
      if (aliveRef.current) setLoadError("更新服务暂时不可用");
      return null;
    }
  }, [commit]);

  useEffect(() => {
    aliveRef.current = true;
    refresh();
    return () => {
      aliveRef.current = false;
      window.clearTimeout(timerRef.current);
      settleWaiters(null);
    };
  }, [refresh, settleWaiters]);

  useEffect(() => {
    window.clearTimeout(timerRef.current);
    if (!APP_UPDATE_BUSY_STATES.has(status?.state)) return undefined;
    timerRef.current = window.setTimeout(async () => {
      const next = await refresh();
      if (next && next.currentVersion !== status.currentVersion) {
        toastRef.current?.(`软件已更新到 ${next.currentVersion}`);
      }
      if (!next && aliveRef.current) {
        settleWaiters(failedStatus("更新服务暂时不可用"));
      }
    }, APP_UPDATE_POLL_MS);
    return () => window.clearTimeout(timerRef.current);
  }, [refresh, settleWaiters, status]);

  const start = useCallback(async (apply, { notify = true } = {}) => {
    if (busyRef.current) return statusRef.current;
    busyRef.current = true;
    setBusy(true);
    try {
      const next = apply ? await api.applyAppUpdate() : await api.checkAppUpdate();
      if (!aliveRef.current) return next;
      commit(next);
      setLoadError("");
      if (notify && (next?.state === "offer" || next?.state === "not_configured")) {
        toastRef.current?.(next.message);
      }
      return next;
    } catch (error) {
      if (aliveRef.current && notify) {
        toastRef.current?.(error?.message || "检查更新失败");
      }
      return null;
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  }, [commit]);

  const waitForSettled = useCallback(() => {
    const current = statusRef.current;
    if (!APP_UPDATE_BUSY_STATES.has(current?.state)) return Promise.resolve(current);
    return new Promise((resolve) => {
      waitersRef.current.add(resolve);
    });
  }, []);

  const checkAndApply = useCallback(async () => {
    let next = await start(false, { notify: false });
    if (!next) return commit(failedStatus("软件检查失败"));

    next = await waitForSettled();
    if (!next) return commit(failedStatus("更新页面已关闭"));
    if (next.state !== "available") {
      if (APP_UPDATE_FAILURE_STATES.has(next.state)) commit(next);
      return next;
    }
    if (!next.availableVersion) {
      return commit(failedStatus("发现软件更新，但缺少版本号"));
    }

    next = await start(true, { notify: false });
    if (!next) return commit(failedStatus("软件更新启动失败"));
    next = await waitForSettled();
    if (!next) return commit(failedStatus("更新页面已关闭"));
    if (APP_UPDATE_FAILURE_STATES.has(next.state)) commit(next);
    return next;
  }, [commit, start, waitForSettled]);

  return {
    status,
    busy,
    loadError,
    refresh,
    start,
    checkAndApply,
  };
}
