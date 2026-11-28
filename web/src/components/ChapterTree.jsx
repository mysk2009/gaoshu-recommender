import React, { useState } from "react";

function MiniHist({ hist = [], activeLevel, onPick, size = "sm" }) {
  const arr = [0, 1, 2, 3, 4, 5].map((lv) => {
    const h = (hist || []).find((x) => x.level === lv) || { level: lv, count: 0 };
    return h.count;
  });
  const max = Math.max(1, ...arr);
  return (
    <span className={`mini-hist ${size}`} aria-label="难度分布">
      {arr.map((c, lv) => {
        const h = c === 0 ? 2 : Math.max(3, Math.round((c / max) * (size === "sm" ? 14 : 18)));
        const on = activeLevel === lv;
        return (
          <button
            key={lv}
            type="button"
            className={`mini-bar ${on ? "on" : ""} ${c === 0 ? "zero" : ""}`}
            style={{ height: h }}
            title={`L${lv} · ${c} 道`}
            onClick={(e) => { e.stopPropagation(); onPick && onPick(on ? null : lv); }}
          />
        );
      })}
    </span>
  );
}

export default function ChapterTree({
  chapters = [], chapter, section, kp, levelMin, levelMax,
  onPickChapter, onPickSection, onPickKp, onPickLevel,
}) {
  const [open, setOpen] = useState(() => {
    const first = chapters.find((c) => c.count > 0) || chapters[0];
    return first ? first.name : null;
  });
  const activeLevel = levelMin !== null && levelMin !== undefined && levelMin === levelMax ? levelMin : null;

  return (
    <div>
      <div className="side-title">章节 · 难度</div>
      <button
        type="button"
        className={`tree-chapter ${!chapter && !kp ? "on" : ""}`}
        onClick={() => onPickChapter(null)}
      >
        <span>全部题目</span>
      </button>

      {chapters.map((ch) => {
        const isOpen = open === ch.name;
        const onChapter = chapter === ch.name;
        return (
          <div key={ch.name} className="tree-node">
            <div className="tree-chapter-row">
              <button
                type="button"
                className={`tree-chapter ${onChapter && activeLevel === null ? "on" : ""}`}
                onClick={() => { setOpen(isOpen ? null : ch.name); onPickChapter(onChapter ? null : ch.name); }}
                title={ch.name}
              >
                <span style={{ display: "flex", gap: 6, alignItems: "center", minWidth: 0 }}>
                  <span className="dim" style={{ fontSize: 10, width: 8 }}>{isOpen ? "−" : "+"}</span>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ch.name}</span>
                </span>
                <span className="tree-count">{ch.count}</span>
              </button>
            </div>
            <div style={{ paddingLeft: 14, marginTop: 2, marginBottom: 4, display: "flex", alignItems: "flex-end", gap: 8 }}>
              <MiniHist
                hist={ch.level_hist}
                activeLevel={onChapter ? activeLevel : null}
                onPick={(lv) => onPickLevel(ch.name, lv)}
              />
            </div>

            {isOpen && (
              <div className="tree-children">
                {(ch.children || []).filter((sec) => sec.count > 0).map((sec) => {
                  const onSec = section === sec.name;
                  return (
                    <div key={sec.name}>
                      <button
                        type="button"
                        className={`tree-child ${onSec ? "on" : ""}`}
                        onClick={() => onPickSection(onSec ? null : sec.name)}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sec.name}</span>
                        <span className="tree-count">{sec.count}</span>
                      </button>
                      <div style={{ paddingLeft: 10, marginBottom: 4 }}>
                        <MiniHist
                          hist={sec.level_hist}
                          activeLevel={onSec ? activeLevel : null}
                          onPick={(lv) => onPickLevel(ch.name, lv, sec.name)}
                          size="xs"
                        />
                      </div>
                      {(sec.kps || []).filter((k) => k.count > 0).map((k) => (
                        <button
                          key={k.kp}
                          type="button"
                          className={`tree-child ${kp === k.kp ? "on" : ""}`}
                          onClick={() => onPickKp(kp === k.kp ? null : k.kp)}
                          style={{ paddingLeft: 10 }}
                        >
                          <span>{k.kp}</span>
                          <span className="tree-count">{k.count}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
