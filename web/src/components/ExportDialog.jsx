import React, { useState } from "react";
import { Link } from "react-router-dom";
import Modal from "./Modal";
import DifficultyBar from "./DifficultyBar";
import * as api from "../lib/api";
import { chunkIds } from "../lib/exportChunks";
import { useApp } from "../App";
import { play } from "../lib/sound";

const MODES = [["paper", "题卷"], ["answer", "答案卷"], ["both", "题卷 + 答案"]];
const PER_PAGE = [2, 3, 4, 6];

/** 导出 PDF 的参数面板：模式 / 每页几道 / 留白行数 / 只导指定难度 */
export default function ExportDialog({ ids = [], title = "导出 PDF", userId, onClose, defaultMode = "paper" }) {
  const { toast, authExpired } = useApp();
  const [mode, setMode] = useState(defaultMode);
  const [perPage, setPerPage] = useState(4);
  const [blank, setBlank] = useState(6);
  const [levels, setLevels] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [errExpired, setErrExpired] = useState(false);

  const toggleLevel = (lv) =>
    setLevels((s) => (s.includes(lv) ? s.filter((x) => x !== lv) : [...s, lv]));

  const run = async () => {
    setBusy(true); setErr(""); setErrExpired(false);
    try {
      const chunks = chunkIds(ids);
      const baseName = mode === "paper" ? "练习卷" : mode === "answer" ? "答案卷" : "题卷+答案";
      for (let index = 0; index < chunks.length; index += 1) {
        const chunk = chunks[index];
        const blob = await api.exportPdf({
          ids: chunk, mode, per_page: perPage, blank_lines: blank,
          levels: levels.length ? levels : null, user_id: userId,
          title: mode === "paper" ? "大学数学学科题目推荐系统 · 练习卷" : "高等数学答案卷",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = chunks.length === 1 ? `${baseName}.pdf` : `${baseName}-第${index + 1}卷.pdf`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      play("ok");
      toast(`已导出 ${ids.length} 道，共 ${chunks.length} 卷`);
      onClose && onClose();
    } catch (e) {
      play("warn");
      setErr(e.message);
      setErrExpired(api.isAuthExpired(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose} width={480}>
      <div className="field">
        <label>导出什么</label>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {MODES.map(([k, label]) => (
            <button key={k} type="button" className={`chip ${mode === k ? "on" : ""}`} onClick={() => setMode(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <label>每页几道</label>
        <div style={{ display: "flex", gap: 6 }}>
          {PER_PAGE.map((n) => (
            <button key={n} type="button" className={`chip ${perPage === n ? "on" : ""}`} onClick={() => setPerPage(n)}>
              {n} 道
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <label htmlFor="bl">每题留白（行）</label>
        <input id="bl" className="input" type="number" min={0} max={20} value={blank}
          onChange={(e) => setBlank(Math.max(0, Math.min(20, Number(e.target.value) || 0)))} />
        <div className="dim xs">做手写题用 4–8 行；只当题单看可以填 0。</div>
      </div>

      <div className="field">
        <label>只导这些难度（不选就是全部）</label>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {[0, 1, 2, 3, 4, 5].map((lv) => (
            <button key={lv} type="button" className={`chip ${levels.includes(lv) ? "on" : ""}`} onClick={() => toggleLevel(lv)}>
              <span className="num">L{lv}</span>
              <DifficultyBar level={lv} />
            </button>
          ))}
        </div>
      </div>

      {err && (
        <div className="notice" style={{ borderLeftColor: "var(--bad)", marginBottom: 12 }}>
          {err}
          {(errExpired || authExpired) && (
            <Link to="/login" className="btn btn-sm" style={{ marginLeft: 8 }}>去登录</Link>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
        <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={run} disabled={busy || ids.length === 0}>
          {busy ? "正在排版…" : `生成 PDF（${ids.length} 道）`}
        </button>
        <button type="button" className="btn" onClick={onClose}>取消</button>
      </div>
    </Modal>
  );
}
