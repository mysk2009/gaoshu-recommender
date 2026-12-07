import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  MAX_CUSTOM_BACKGROUND_TOTAL_BYTES,
  MAX_CUSTOM_BACKGROUNDS,
  addBackground,
  consumeBackgroundMigrationNotice,
  getConfig,
  listBackgrounds,
  removeBackground,
  revokeBackgroundUrls,
  setConfig,
  subscribeCustomBackgrounds,
  totalCustomBackgroundBytes,
} from "../lib/customBackgrounds";

const EMPTY_SETTINGS = {
  enabled: false,
  intervalMinutes: 10,
  order: [],
  activeId: "",
  images: [],
};

function formatMegabytes(bytes) {
  return (Number(bytes || 0) / (1024 * 1024)).toFixed(1);
}

export default function BackgroundSettings({ toast }) {
  const [settings, setSettings] = useState(EMPTY_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const imagesRef = useRef([]);
  const loadSequence = useRef(0);
  const totalBytes = totalCustomBackgroundBytes(settings.images);
  const storagePercent = Math.round((totalBytes / MAX_CUSTOM_BACKGROUND_TOTAL_BYTES) * 100);

  const refresh = useCallback(async () => {
    const loadId = ++loadSequence.current;
    try {
      const [images, config] = await Promise.all([listBackgrounds(), getConfig()]);
      if (loadId !== loadSequence.current) {
        revokeBackgroundUrls(images);
        return;
      }
      const previousImages = imagesRef.current;
      imagesRef.current = images;
      setSettings({ ...config, images });
      setLoading(false);
      revokeBackgroundUrls(previousImages);
      const notice = consumeBackgroundMigrationNotice();
      if (notice?.message) toast?.(notice.message);
    } catch (error) {
      if (loadId === loadSequence.current) {
        setLoading(false);
        toast?.(error.message || "背景图读取失败");
      }
    }
  }, [toast]);

  useEffect(() => {
    const unsubscribe = subscribeCustomBackgrounds(refresh);
    refresh();
    return () => {
      unsubscribe();
      loadSequence.current += 1;
      revokeBackgroundUrls(imagesRef.current);
      imagesRef.current = [];
    };
  }, [refresh]);

  const toggleEnabled = async () => {
    if (busy) return;
    try {
      const saved = await setConfig({ enabled: !settings.enabled });
      setSettings((current) => ({ ...current, ...saved }));
    } catch (error) {
      toast?.(error.message || "背景设置保存失败");
    }
  };

  const importImages = async (files) => {
    const picked = Array.from(files || []);
    if (!picked.length || busy || loading) return;
    const imageFiles = picked.filter((file) => (
      String(file.type || "").startsWith("image/")
      || /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(file.name || "")
    ));
    if (!imageFiles.length) {
      toast?.("只能拖图片进来");
      return;
    }
    if (imageFiles.length < picked.length) toast?.("只能拖图片进来");
    if (settings.images.length >= MAX_CUSTOM_BACKGROUNDS) {
      toast?.("最多 40 张");
      return;
    }

    setBusy(true);
    let succeeded = 0;
    let failed = 0;
    const reasons = [];
    const failureDetails = [];
    let stoppedForCount = false;
    try {
      for (let index = 0; index < imageFiles.length; index += 1) {
        if (stoppedForCount) {
          failed += imageFiles.length - index;
          break;
        }
        setProgress(`正在压缩 ${index + 1}/${imageFiles.length}…`);
        const result = await addBackground(imageFiles[index]);
        if (result.ok) {
          succeeded += 1;
          continue;
        }
        failed += 1;
        if (result.reason && !reasons.includes(result.reason)) reasons.push(result.reason);
        failureDetails.push(`${imageFiles[index].name || "图片"}：${result.reason || "保存失败"}`);
        if (result.reason === "最多 40 张") {
          stoppedForCount = true;
        }
      }

      await refresh();
      if (imageFiles.length === 1 && failed === 1 && succeeded === 0) {
        toast?.(reasons[0] || "图片导入失败");
      } else if (failed || imageFiles.length > 1) {
        const details = failureDetails.slice(0, 3).join("；");
        const remaining = failureDetails.length > 3 ? `；另有 ${failureDetails.length - 3} 张失败` : "";
        toast?.(`成功 ${succeeded} 张，失败 ${failed} 张${details ? `（${details}${remaining}）` : ""}`);
      } else if (succeeded) {
        toast?.("已导入 1 张背景图");
      }
    } catch (error) {
      toast?.(error.message || "图片处理失败");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const chooseImages = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    await importImages(files);
  };

  const onDragEnter = (event) => {
    event.preventDefault();
    if (!event.dataTransfer?.types?.includes("Files")) return;
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  };

  const onDragLeave = (event) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onDrop = (event) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    importImages(event.dataTransfer?.files);
  };

  const removeImage = async (id) => {
    if (busy) return;
    try {
      await removeBackground(id);
      await refresh();
      toast?.("已删除背景图");
    } catch (error) {
      toast?.(error.message || "背景图删除失败");
    }
  };

  const setIntervalDraft = (value) => {
    setSettings((current) => ({ ...current, intervalMinutes: value }));
  };

  const commitInterval = async () => {
    const number = Math.round(Number(settings.intervalMinutes));
    const intervalMinutes = Number.isFinite(number)
      ? Math.max(1, Math.min(1440, number))
      : 10;
    try {
      const saved = await setConfig({ intervalMinutes });
      setSettings((current) => ({ ...current, ...saved }));
    } catch (error) {
      toast?.(error.message || "轮换间隔保存失败");
    }
  };

  return (
    <div
      className={`background-settings${dragging ? " is-dragging" : ""}`}
      data-background-settings
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <p
        className={`background-storage-usage${storagePercent > 80 ? " is-warning" : ""}`}
        data-background-storage
        data-background-count={settings.images.length}
        data-background-bytes={totalBytes}
        title="按 IndexedDB 中压缩后 Blob 的实际字节数计算"
      >
        已用 {formatMegabytes(totalBytes)} MB / 上限 200 MB（{storagePercent}%）· 共 {settings.images.length} 张
        <small>图片以压缩 Blob 保存在本机 IndexedDB</small>
      </p>

      <div className="background-setting-row">
        <span>
          <strong>启用自定义背景</strong>
          <small>铺在有读稿遮罩的页面最底层</small>
        </span>
        <button
          type="button"
          className={`background-switch${settings.enabled ? " is-on" : ""}`}
          aria-pressed={settings.enabled}
          disabled={busy || loading}
          onClick={toggleEnabled}
        >
          {settings.enabled ? "已开启" : "已关闭"}
        </button>
      </div>

      <div className="background-actions">
        <label className="btn btn-sm background-import">
          {busy ? (progress || "正在压缩…") : loading ? "正在读取…" : "选择文件"}
          <input
            type="file"
            accept="image/*"
            multiple
            disabled={busy || loading}
            onChange={chooseImages}
          />
        </label>
        <span className="background-count">
          已导入 {settings.images.length} / {MAX_CUSTOM_BACKGROUNDS} 张
        </span>
      </div>
      <span className="background-drop-hint">也可以直接把多张图片拖到这里</span>

      {loading ? (
        <div className="background-empty">正在读取本机背景图…</div>
      ) : settings.images.length ? (
        <div className="background-thumb-grid">
          {settings.images.map((image) => (
            <figure className="background-thumb" key={image.id}>
              <img src={image.url} alt={image.name} loading="lazy" />
              <button
                type="button"
                aria-label={`删除 ${image.name}`}
                title={`删除 ${image.name}`}
                disabled={busy}
                onClick={() => removeImage(image.id)}
              >
                ×
              </button>
            </figure>
          ))}
        </div>
      ) : (
        <div className="background-empty">还没有背景图，可一次选择多张。</div>
      )}

      <label className="background-interval">
        <span>轮换间隔</span>
        <input
          className="input"
          type="number"
          min="1"
          max="1440"
          step="1"
          inputMode="numeric"
          disabled={busy || loading}
          value={settings.intervalMinutes}
          onChange={(event) => setIntervalDraft(event.target.value)}
          onBlur={commitInterval}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <span>分钟</span>
      </label>
      <p className="background-local-note">图片只存在你这台电脑的 IndexedDB 中，不会上传。</p>
    </div>
  );
}
