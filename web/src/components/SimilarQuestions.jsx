import React, { useState } from "react";
import Hint from "./Hint";
import Markdown from "./Markdown";
import * as api from "../lib/api";

const GROUP_PREVIEW = 6;

/**
 * 同型题：库内检索，分「同知识点」「同小节」两组，各自折叠；
 * 题目就地展开显示题干，点「看解析」拉这一题的答案与分步解析，不跳页。
 */
export default function SimilarQuestions({ questionId }) {
  const [groups, setGroups] = useState([]);
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [openGroups, setOpenGroups] = useState({});
  const [openAll, setOpenAll] = useState({});
  const [openCards, setOpenCards] = useState({});
  const [details, setDetails] = useState({});

  const load = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.similarQuestions(questionId, 0);
      setGroups(Array.isArray(r.groups) ? r.groups : []);
      setTarget(r.target || null);
      setOpenGroups({ "same-kp": true, others: false });
      setOpenAll({});
      setOpenCards({});
      setLoaded(true);
    } catch (e) {
      setError(e.message || "检索失败");
    } finally {
      setBusy(false);
    }
  };

  const toggleCard = async (id) => {
    setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));
    if (details[id]) return;
    try {
      const q = await api.question(id);
      setDetails((prev) => ({
        ...prev,
        [id]: { answer: q.answer || "", solution: q.solution || [], loading: false },
      }));
    } catch (e) {
      setDetails((prev) => ({ ...prev, [id]: { error: e.message || "读取失败" } }));
    }
  };

  const showSolution = async (id) => {
    setDetails((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), solutionOpen: !(prev[id] || {}).solutionOpen } }));
    const current = details[id];
    if (current && (current.answer !== undefined || current.error)) return;
    try {
      const q = await api.question(id);
      setDetails((prev) => ({
        ...prev,
        [id]: { ...(prev[id] || {}), answer: q.answer || "", solution: q.solution || [] },
      }));
    } catch (e) {
      setDetails((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), error: e.message || "读取失败" } }));
    }
  };

  return (
    <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={load}>
          {busy ? "正在检索题库…" : loaded ? "重新检索" : "同型题（题库内）"}
        </button>
        <Hint
          label="同型题说明"
          text="从题库里按知识点检索同类型的题：先同知识点，再同小节；每组按难度从低到高排。不需要配置模型密钥。每组默认显示前 6 道，可展开全部。"
        />
      </div>

      {error && <div className="notice" style={{ marginTop: 12, borderLeftColor: "var(--bad)" }}>{error}</div>}

      {groups.map((group) => {
        const items = group.items || [];
        const expanded = !!openAll[group.key];
        const opened = openGroups[group.key] !== false;
        const shown = expanded ? items : items.slice(0, GROUP_PREVIEW);
        return (
          <section key={group.key} style={{ marginTop: 14, border: "1px solid var(--line)", borderRadius: "var(--r-sm, 6px)" }}>
            <button
              type="button"
              onClick={() => setOpenGroups((prev) => ({ ...prev, [group.key]: !(prev[group.key] !== false) }))}
              style={{
                display: "flex", width: "100%", alignItems: "center", justifyContent: "space-between",
                gap: 8, padding: "10px 12px", background: "transparent", border: 0, cursor: "pointer",
                fontSize: "var(--sm)", color: "var(--ink)", textAlign: "left",
              }}
              aria-expanded={opened}
            >
              <span>{group.title} · {items.length} 道</span>
              <span className="dim xs">{opened ? "收起 ▴" : "展开 ▾"}</span>
            </button>

            {opened && (
              <div style={{ padding: "0 12px 12px" }}>
                {items.length === 0 && <div className="dim xs">这一组暂时没有题。</div>}
                {shown.map((item) => {
                  const cardOpen = !!openCards[item.id];
                  const detail = details[item.id] || {};
                  return (
                    <article key={item.id} style={{ borderTop: "1px solid var(--line)", padding: "10px 0" }}>
                      <button
                        type="button"
                        onClick={() => toggleCard(item.id)}
                        style={{
                          display: "flex", width: "100%", gap: 8, alignItems: "baseline",
                          justifyContent: "space-between", background: "transparent", border: 0,
                          padding: 0, cursor: "pointer", textAlign: "left", color: "var(--ink)",
                        }}
                        aria-expanded={cardOpen}
                      >
                        <span className="dim xs">{item.kp_main} · L{item.level} · {item.type}</span>
                        <span className="dim xs">{cardOpen ? "收起 ▴" : "看题 ▾"}</span>
                      </button>
                      {cardOpen && (
                        <div style={{ marginTop: 8 }}>
                          <div style={{ fontSize: "var(--sm)", lineHeight: 1.8 }}>
                            <Markdown text={item.stem || ""} />
                          </div>
                          {detail.error && <div className="dim xs" style={{ color: "var(--bad)" }}>{detail.error}</div>}
                          <button
                            type="button" className="btn btn-sm btn-quiet" style={{ marginTop: 8 }}
                            onClick={() => showSolution(item.id)}
                          >
                            {detail.solutionOpen ? "收起解析" : "看解析"}
                          </button>
                          {detail.solutionOpen && (
                            <div style={{ marginTop: 8, fontSize: "var(--sm)", lineHeight: 1.8 }}>
                              {detail.answer ? <div><b>答案：</b><Markdown text={String(detail.answer)} /></div> : null}
                              {(detail.solution || []).length > 0 ? (
                                (detail.solution || []).map((step, index) => (
                                  <div key={index} style={{ marginTop: 4 }}>
                                    <Markdown text={`（${index + 1}）${step}`} />
                                  </div>
                                ))
                              ) : (
                                <div className="dim xs">这道题暂无分步解析。</div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
                {items.length > GROUP_PREVIEW && (
                  <button
                    type="button" className="btn btn-sm btn-quiet" style={{ marginTop: 10 }}
                    onClick={() => setOpenAll((prev) => ({ ...prev, [group.key]: !expanded }))}
                  >
                    {expanded ? `收起，只看前 ${GROUP_PREVIEW} 道` : `展开全部 ${items.length} 道 ▾`}
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}

      {loaded && groups.every((g) => (g.items || []).length === 0) && (
        <div className="dim xs" style={{ marginTop: 12 }}>
          这套题库里还没有可推荐的同类题{target && target.kp_main ? `（本题知识点：${target.kp_main}）` : ""}。
        </div>
      )}
    </div>
  );
}
