import React, { useEffect, useState } from "react";
import * as api from "../lib/api";

export default function QbankUpgradeNotice({ toast, onRetried }) {
  const [status, setStatus] = useState(null);
  const [closed, setClosed] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let alive = true;
    api.qbankUpgradeStatus()
      .then((result) => {
        if (alive && result?.failed) setStatus(result);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!status?.failed || closed) return null;

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      const result = await api.retryQbankUpgrade();
      if (result?.failed) {
        setStatus(result);
        toast?.(`题库升级仍未成功：${result.reason || "未知原因"}`);
      } else {
        setStatus(null);
        toast?.(`题库升级完成，当前共 ${Number(result?.total || 0)} 道`);
        await onRetried?.();
      }
    } catch (error) {
      toast?.(`重试题库升级失败：${error?.message || "请稍后再试"}`);
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="bleed-inner" style={{ marginTop: 12 }}>
      <div
        className="notice notice-accent"
        role="alert"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <span>
          题库升级没成功（{status.reason || "未知原因"}），当前仍是旧题库。
        </span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={retry}
          disabled={retrying}
        >
          {retrying ? "正在重试…" : "重试升级"}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-quiet"
          onClick={() => setClosed(true)}
          disabled={retrying}
        >
          关闭提示
        </button>
      </div>
    </div>
  );
}
