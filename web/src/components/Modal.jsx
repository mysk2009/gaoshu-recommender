import React, { useEffect, useId } from "react";
import { createPortal } from "react-dom";

export default function Modal({
  title, children, onClose, width = 440, className = "", showClose = true,
}) {
  const titleId = useId();

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose && onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="modal-mask" onClick={onClose}>
      <div
        className={`modal ${className}`.trim()}
        style={{ maxWidth: width }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        {showClose && (
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            ×
          </button>
        )}
        {title && (
          <div id={titleId} className="h3 modal-title" style={{ marginBottom: 16 }}>
            {title}
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
