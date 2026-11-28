import React from "react";

/**
 * 说明 / 条款正文的分节列表。
 *
 * 使用说明与免责声明都是「若干节，每节若干条」的形状，渲染完全一致，抽在这里，
 * 改排版时两页一起变，不会改了一页忘了另一页。
 */
export default function DocSections({ sections }) {
  return sections.map((sec) => (
    <section key={sec.title} style={{ marginBottom: 26 }}>
      <div className="side-title" style={{ marginBottom: 8 }}>{sec.title}</div>
      <ol style={{ paddingLeft: 20, margin: 0 }}>
        {sec.items.map((item, i) => (
          <li
            key={i}
            style={{ marginBottom: 10, fontSize: "var(--base)", lineHeight: 1.9, color: "var(--ink-2)" }}
          >
            {item}
          </li>
        ))}
      </ol>
    </section>
  ));
}
