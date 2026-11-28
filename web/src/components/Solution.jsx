import React, { useState } from "react";
import Formula from "./Formula";

/** 解析：整块默认收起，一条都不预先展开（防抄）。展开时回调 onOpen。 */
export default function Solution({ steps = [], onOpen }) {
  const [open, setOpen] = useState(false);
  if (!steps || steps.length === 0) return null;
  const toggle = () => {
    const v = !open;
    setOpen(v);
    if (v && onOpen) onOpen();
  };
  return (
    <div>
      <button type="button" className="solution-toggle" data-sound="open" onClick={toggle} aria-expanded={open}>
        <span>{open ? "收起解析" : `看解析（共 ${steps.length} 步）`}</span>
        <span className="dim" style={{ fontSize: 12 }}>{open ? "收起 △" : "展开 ▽"}</span>
      </button>
      <div className="solution-body" style={{ maxHeight: open ? "none" : 0, opacity: open ? 1 : 0 }}>
        <div style={{ padding: "12px 0 4px" }}>
          {steps.map((s, i) => (
            <div className="solution-step" key={i}>
              <em>{String(i + 1).padStart(2, "0")}</em>
              <div style={{ flex: 1, minWidth: 0 }}>
                <Formula text={s} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
