import React, { useEffect, useRef, useState } from "react";

/**
 * 小问号：点一下才展开说明，避免把解释文字常驻在页面上。
 * 用法：<Hint text="按艾宾浩斯遗忘曲线折算……" />
 */
export default function Hint({ text, label = "说明" }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (event) => {
      if (boxRef.current && !boxRef.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span ref={boxRef} style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          width: 16, height: 16, marginLeft: 6, padding: 0, lineHeight: "14px",
          borderRadius: "50%", border: "1px solid var(--line-2)",
          background: "var(--paper)", color: "var(--ink-3)",
          fontSize: 11, cursor: "pointer", flex: "0 0 auto",
        }}
      >
        ?
      </button>
      {open && (
        <div
          role="tooltip"
          style={{
            position: "absolute", top: 22, left: 0, zIndex: 30,
            width: 280, padding: "10px 12px",
            background: "var(--paper)", border: "1px solid var(--line)",
            borderRadius: "var(--r-sm, 6px)", boxShadow: "0 6px 20px rgba(0,0,0,.12)",
            fontSize: "var(--xs, 12px)", lineHeight: 1.7, color: "var(--ink-2)",
            textTransform: "none", letterSpacing: "normal",
            whiteSpace: "normal",
          }}
        >
          {text}
        </div>
      )}
    </span>
  );
}
