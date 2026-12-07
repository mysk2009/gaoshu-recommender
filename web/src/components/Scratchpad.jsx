import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const STORAGE_PREFIX = "scratchpad:v1:";
const MAX_STORAGE_BYTES = 2 * 1024 * 1024;
const SAVE_DELAY_MS = 140;
const COLORS = [
  { value: "#17231f", label: "黑色" },
  { value: "#1769d2", label: "蓝色" },
  { value: "#c43b32", label: "红色" },
];
const WIDTHS = [
  { value: 2, label: "细" },
  { value: 4, label: "中" },
  { value: 7, label: "粗" },
];

const storageKey = (questionId) => `${STORAGE_PREFIX}${questionId}`;
const dataUrlBytes = (value) => new Blob([value]).size;

function PenIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m4.2 19.8 1.1-4.4L16.5 4.2a2.1 2.1 0 0 1 3 0l.3.3a2.1 2.1 0 0 1 0 3L8.6 18.7z" />
      <path d="m14.8 5.9 3.3 3.3M5.3 15.4l3.3 3.3" />
    </svg>
  );
}

function EraserIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m4.1 15.1 8.8-8.8a2 2 0 0 1 2.8 0l1.9 1.9a2 2 0 0 1 0 2.8l-6.9 6.9H6.5z" />
      <path d="m10.7 8.5 4.8 4.8M11.1 17.9H20" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 7h14M9 7V4.8h6V7M7.2 7l.8 12h8l.8-12M10 10.5v5M14 10.5v5" />
    </svg>
  );
}

export default function Scratchpad({ questionId }) {
  const normalizedId = String(questionId);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("pen");
  const [color, setColor] = useState(COLORS[0].value);
  const [width, setWidth] = useState(WIDTHS[2].value);
  const [status, setStatus] = useState("");
  const canvasRef = useRef(null);
  const fabRef = useRef(null);
  const closeRef = useRef(null);
  const activeQuestionRef = useRef(normalizedId);
  const hasContentRef = useRef(false);
  const drawingRef = useRef(null);
  const loadSeqRef = useRef(0);
  const saveTimerRef = useRef(0);
  const modeRef = useRef(mode);
  const colorRef = useRef(color);
  const widthRef = useRef(width);

  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => { colorRef.current = color; }, [color]);
  useEffect(() => { widthRef.current = width; }, [width]);

  const cancelScheduledSave = useCallback(() => {
    if (!saveTimerRef.current) return;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = 0;
  }, []);

  const applyBrush = useCallback((context, erase = modeRef.current === "erase") => {
    const penWidth = widthRef.current;
    context.globalCompositeOperation = erase ? "destination-out" : "source-over";
    context.strokeStyle = colorRef.current;
    context.fillStyle = colorRef.current;
    context.lineWidth = erase ? penWidth * 3.5 : penWidth;
    context.lineCap = "round";
    context.lineJoin = "round";
  }, []);

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    loadSeqRef.current += 1;
    const context = canvas.getContext("2d");
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.restore();
    hasContentRef.current = false;
  }, []);

  const resizeCanvas = useCallback((preserve) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // 尺寸变化后旧 CSS 坐标会失真，当前这一笔必须从新坐标重新开始。
    drawingRef.current = null;
    const oldWidth = canvas.width;
    const oldHeight = canvas.height;
    const hadPixels = preserve && hasContentRef.current && oldWidth > 0 && oldHeight > 0;
    let previous = null;

    if (hadPixels) {
      previous = document.createElement("canvas");
      previous.width = oldWidth;
      previous.height = oldHeight;
      previous.getContext("2d").drawImage(canvas, 0, 0);
    }

    const dpr = Math.max(1, Number(window.devicePixelRatio) || 1);
    const cssWidth = Math.max(1, window.innerWidth);
    const cssHeight = Math.max(1, window.innerHeight);
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;

    const context = canvas.getContext("2d");
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (previous) {
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalCompositeOperation = "source-over";
      context.drawImage(previous, 0, 0, canvas.width, canvas.height);
      context.restore();
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }, []);

  const encodeDraft = useCallback(() => {
    const canvas = canvasRef.current;
    let dataUrl = canvas.toDataURL("image/png");
    let bytes = dataUrlBytes(dataUrl);
    if (bytes <= MAX_STORAGE_BYTES) return { dataUrl, bytes, compressed: false };

    const source = document.createElement("canvas");
    source.width = canvas.width;
    source.height = canvas.height;
    source.getContext("2d").drawImage(canvas, 0, 0);
    let nextWidth = source.width;
    let nextHeight = source.height;

    while (bytes > MAX_STORAGE_BYTES && Math.max(nextWidth, nextHeight) > 160) {
      const reduced = document.createElement("canvas");
      nextWidth = Math.max(1, Math.round(nextWidth * 0.82));
      nextHeight = Math.max(1, Math.round(nextHeight * 0.82));
      reduced.width = nextWidth;
      reduced.height = nextHeight;
      reduced.getContext("2d").drawImage(source, 0, 0, nextWidth, nextHeight);
      source.width = nextWidth;
      source.height = nextHeight;
      source.getContext("2d").drawImage(reduced, 0, 0);
      dataUrl = source.toDataURL("image/png");
      bytes = dataUrlBytes(dataUrl);
    }

    if (bytes > MAX_STORAGE_BYTES) {
      throw new Error("draft-too-large");
    }
    return { dataUrl, bytes, compressed: true };
  }, []);

  const saveQuestion = useCallback((targetId = activeQuestionRef.current) => {
    const canvas = canvasRef.current;
    if (!canvas || !hasContentRef.current) return false;
    try {
      const draft = encodeDraft();
      localStorage.setItem(storageKey(targetId), draft.dataUrl);
      return true;
    } catch (error) {
      setStatus("草稿保存失败，请检查本机存储空间");
      return false;
    }
  }, [encodeDraft]);

  const scheduleSave = useCallback((targetId = activeQuestionRef.current) => {
    cancelScheduledSave();
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = 0;
      saveQuestion(targetId);
    }, SAVE_DELAY_MS);
  }, [cancelScheduledSave, saveQuestion]);

  useEffect(() => {
    cancelScheduledSave();
    activeQuestionRef.current = normalizedId;
    hasContentRef.current = false;
    resizeCanvas(false);
    const sequence = ++loadSeqRef.current;
    setStatus("");

    let saved = "";
    try {
      saved = localStorage.getItem(storageKey(normalizedId)) || "";
    } catch (error) {
      setStatus("草稿读取失败，请检查本机存储权限");
      return undefined;
    }

    if (saved) {
      const image = new Image();
      image.onload = () => {
        const canvas = canvasRef.current;
        if (!canvas || sequence !== loadSeqRef.current) return;
        const context = canvas.getContext("2d");
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalCompositeOperation = "source-over";
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        context.restore();
        hasContentRef.current = true;
      };
      image.onerror = () => {
        if (sequence === loadSeqRef.current) setStatus("这道题的草稿图片无法读取");
      };
      image.src = saved;
    }

    return () => {
      cancelScheduledSave();
      saveQuestion(normalizedId);
    };
  }, [normalizedId, resizeCanvas, saveQuestion, cancelScheduledSave]);

  useEffect(() => {
    const onResize = () => resizeCanvas(true);
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, [resizeCanvas]);

  useEffect(() => {
    const onPageHide = () => saveQuestion(activeQuestionRef.current);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
    };
  }, [saveQuestion]);

  useEffect(() => {
    document.documentElement.classList.toggle("gs-scratchpad-open", open);
    return () => document.documentElement.classList.remove("gs-scratchpad-open");
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        saveQuestion(activeQuestionRef.current);
        drawingRef.current = null;
        setOpen(false);
        window.requestAnimationFrame(() => fabRef.current?.focus());
        return;
      }
      if ((event.key === "e" || event.key === "E") && !event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        setMode((current) => (current === "erase" ? "pen" : "erase"));
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, saveQuestion]);

  useEffect(() => {
    if (!open) return undefined;
    const frame = window.requestAnimationFrame(() => closeRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const pointFromEvent = (event) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
    };
  };

  const isCoordinateJump = (drawing, point, canvas) => {
    const rect = canvas.getBoundingClientRect();
    const jumpLimit = Math.max(80, Math.min(rect.width, rect.height) * 0.5);
    return Math.hypot(point.x - drawing.last.x, point.y - drawing.last.y) > jumpLimit;
  };

  const onPointerDown = (event) => {
    if (!event.isPrimary) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = pointFromEvent(event);
    const canvas = canvasRef.current;
    if (!point || !canvas) return;
    event.preventDefault();
    try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* 旧 WebView 不提供捕获 */ }
    const context = canvas.getContext("2d");
    applyBrush(context);
    context.beginPath();
    context.arc(point.x, point.y, context.lineWidth / 2, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.moveTo(point.x, point.y);
    drawingRef.current = { pointerId: event.pointerId, last: point };
    hasContentRef.current = true;
    setStatus("");
  };

  const onPointerMove = (event) => {
    if (!event.isPrimary) return;
    const drawing = drawingRef.current;
    const canvas = canvasRef.current;
    if (!drawing || drawing.pointerId !== event.pointerId || !canvas) return;
    event.preventDefault();
    const point = pointFromEvent(event);
    if (!point) return;
    const context = canvas.getContext("2d");
    if (isCoordinateJump(drawing, point, canvas)) {
      // 捕获期间滚动或缩放会造成坐标突变。丢掉旧路径，从当前位置重新起笔。
      context.beginPath();
      context.moveTo(point.x, point.y);
      drawing.last = point;
      return;
    }
    applyBrush(context);
    const middle = {
      x: (drawing.last.x + point.x) / 2,
      y: (drawing.last.y + point.y) / 2,
    };
    context.quadraticCurveTo(drawing.last.x, drawing.last.y, middle.x, middle.y);
    context.stroke();
    context.beginPath();
    context.moveTo(middle.x, middle.y);
    drawing.last = point;
  };

  const finishStroke = (event) => {
    if (!event.isPrimary) return;
    const drawing = drawingRef.current;
    const canvas = canvasRef.current;
    if (!drawing || drawing.pointerId !== event.pointerId || !canvas) return;
    event.preventDefault();
    const point = pointFromEvent(event);
    if (point && !isCoordinateJump(drawing, point, canvas)) {
      const context = canvas.getContext("2d");
      applyBrush(context);
      context.quadraticCurveTo(drawing.last.x, drawing.last.y, point.x, point.y);
      context.stroke();
    }
    drawingRef.current = null;
    try { canvas.releasePointerCapture(event.pointerId); } catch (error) { /* 忽略 */ }
    scheduleSave(activeQuestionRef.current);
  };

  const cancelStroke = (event) => {
    const drawing = drawingRef.current;
    if (!drawing || drawing.pointerId !== event.pointerId) return;
    drawingRef.current = null;
    scheduleSave(activeQuestionRef.current);
  };

  const close = () => {
    saveQuestion(activeQuestionRef.current);
    drawingRef.current = null;
    setOpen(false);
    window.requestAnimationFrame(() => fabRef.current?.focus());
  };

  const clearDraft = () => {
    if (!window.confirm("确定清空这道题的草稿？")) return;
    cancelScheduledSave();
    clearCanvas();
    try {
      localStorage.removeItem(storageKey(activeQuestionRef.current));
      setStatus("已清空这道题的草稿");
    } catch (error) {
      setStatus("草稿已清空，但本机存档删除失败");
    }
  };

  const layer = (
    <div
      className={`scratchpad-layer${open ? " is-open" : ""}`}
      role={open ? "dialog" : undefined}
      aria-modal={open ? "true" : undefined}
      aria-label={open ? "透明演算纸" : undefined}
      aria-hidden={!open}
    >
      <canvas
        ref={canvasRef}
        className="scratchpad-canvas"
        aria-label="手写演算区域"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={cancelStroke}
        onLostPointerCapture={cancelStroke}
      />

      {open && (
        <>
          <div className="scratchpad-toolbar" role="toolbar" aria-label="演算纸工具">
            <button ref={closeRef} type="button" className="scratchpad-tool is-close" onClick={close}>
              <span aria-hidden="true">×</span>
              关闭
            </button>
            <span className="scratchpad-divider" aria-hidden="true" />
            <button
              type="button"
              className={`scratchpad-tool${mode === "erase" ? " is-selected" : ""}`}
              aria-label="橡皮"
              aria-pressed={mode === "erase"}
              onClick={() => setMode(mode === "erase" ? "pen" : "erase")}
            >
              <EraserIcon />
              橡皮
            </button>
            <button type="button" className="scratchpad-tool is-danger" onClick={clearDraft}>
              <TrashIcon />
              清空
            </button>
            <span className="scratchpad-divider" aria-hidden="true" />
            <div className="scratchpad-options" role="group" aria-label="笔的颜色">
              {COLORS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`scratchpad-color${color === item.value ? " is-selected" : ""}`}
                  aria-label={item.label}
                  aria-pressed={color === item.value}
                  title={item.label}
                  onClick={() => {
                    setColor(item.value);
                    setMode("pen");
                  }}
                >
                  <i style={{ background: item.value }} />
                </button>
              ))}
            </div>
            <div className="scratchpad-options" role="group" aria-label="笔的粗细">
              {WIDTHS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`scratchpad-width${width === item.value ? " is-selected" : ""}`}
                  aria-label={`${item.label}笔`}
                  aria-pressed={width === item.value}
                  onClick={() => {
                    setWidth(item.value);
                    setMode("pen");
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="scratchpad-shortcuts" aria-hidden="true">Esc 关闭 · E 橡皮</span>
          </div>

          {status && <div className="scratchpad-status" role="status">{status}</div>}
        </>
      )}
    </div>
  );

  return (
    <>
      <button
        ref={fabRef}
        type="button"
        className="scratchpad-fab"
        aria-label="打开演算纸"
        title="演算纸（草稿）"
        hidden={open}
        onClick={() => {
          resizeCanvas(true);
          setOpen(true);
        }}
      >
        <PenIcon />
      </button>
      {createPortal(layer, document.body)}
    </>
  );
}
