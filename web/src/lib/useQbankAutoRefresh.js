import { useCallback, useEffect, useRef } from "react";
import * as api from "./api";
import { getStudentQbankSettings } from "./store";

export const QBANK_AUTO_REFRESH_EVENT = "gs-qbank-auto-refresh";
export const QBANK_VERSION_CHANGED_EVENT = "gs-qbank-version-changed";
export const QBANK_POLL_MS = 20000;

function emit(eventName, detail) {
  try {
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  } catch (e) {
    /* 非浏览器测试环境忽略 */
  }
}

function changeDetail(previous, current, source = "local") {
  const previousCount = Number(previous?.count || 0);
  const count = Number(current?.count || 0);
  return {
    source,
    version: current?.version || "",
    count,
    previousCount,
    delta: Math.max(0, count - previousCount),
  };
}

/**
 * 每 20 秒检查一次题库版本。发现变化时只通知页面，不替用户静默换库；
 * 用户点「一键刷新」后，题库页自己重新拉题目和分类。
 */
export function useQbankAutoRefresh({ enabled, user, onVersionChange }) {
  const baselineRef = useRef(null);
  const noticedRef = useRef("");
  const intervalRef = useRef(0);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const latestRef = useRef({ enabled, user, onVersionChange });
  latestRef.current = { enabled, user, onVersionChange };

  const notify = useCallback((detail) => {
    emit(QBANK_VERSION_CHANGED_EVENT, detail);
    latestRef.current.onVersionChange?.(detail);
  }, []);

  const check = useCallback(async () => {
    if (!latestRef.current.enabled || document.hidden || busyRef.current) return;
    busyRef.current = true;
    try {
      const current = await api.qbankVersion();
      if (!mountedRef.current) return;

      const baseline = baselineRef.current;
      if (!baseline) {
        baselineRef.current = current;
        return;
      }

      if (current.version !== baseline.version) {
        baselineRef.current = current;
        const detail = changeDetail(baseline, current);
        if (noticedRef.current !== `local:${detail.version}`) {
          noticedRef.current = `local:${detail.version}`;
          notify(detail);
        }
        return;
      }

      const currentUser = latestRef.current.user;
      const settings = getStudentQbankSettings();
      if (!currentUser || !settings.configured) return;

      const info = await api.getQbankUpdateInfo({
        address: settings.address || api.DEFAULT_SYNC_ADDRESS,
        classCode: settings.classCode,
        secret: settings.secret,
      });
      if (!info?.hasUpdate || !mountedRef.current) return;

      const fingerprint = [
        settings.classCode || "",
        Number(info.classSeq ?? info.class_seq ?? 0),
        Number(info.globalSeq ?? info.global_seq ?? 0),
        Number(info.classCount ?? info.count ?? 0),
        Number(info.globalCount ?? 0),
      ].join(":");
      if (noticedRef.current === `cloud:${fingerprint}`) return;
      noticedRef.current = `cloud:${fingerprint}`;
      notify({
        ...changeDetail(current, current, "cloud"),
        delta: Number(info.classCount ?? info.count ?? 0),
        classCount: Number(info.classCount ?? info.count ?? 0),
        globalCount: Number(info.globalCount ?? 0),
      });
    } catch (e) {
      // 轮询失败保持安静，下一轮自动重试。
    } finally {
      busyRef.current = false;
    }
  }, [notify]);

  useEffect(() => {
    mountedRef.current = true;
    window.clearInterval(intervalRef.current);

    const poll = () => {
      if (!latestRef.current.enabled || document.hidden) return;
      check();
    };

    const startPolling = () => {
      window.clearInterval(intervalRef.current);
      intervalRef.current = window.setInterval(poll, QBANK_POLL_MS);
    };

    const onVisibility = () => {
      window.clearInterval(intervalRef.current);
      if (document.hidden) return;
      check();
      startPolling();
    };

    baselineRef.current = null;
    noticedRef.current = "";
    if (enabled) {
      check();
      startPolling();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      mountedRef.current = false;
      window.clearInterval(intervalRef.current);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [check, enabled, user?.user_id, user?.token]);
}
