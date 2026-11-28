import React, { useEffect, useMemo, useState } from "react";
import * as api from "../lib/api";
import { useApp } from "../App";
import Modal from "./Modal";
import DifficultyBar from "./DifficultyBar";
import Formula from "./Formula";
import AdminImport from "../pages/AdminImport";
import { QBANK_AUTO_REFRESH_EVENT } from "../lib/useQbankAutoRefresh";

const BATCH_STORE_KEY = "gaoshu.mybankBatches";

function readBatchStore() {
  try {
    const value = JSON.parse(window.localStorage.getItem(BATCH_STORE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (e) {
    return {};
  }
}

function rememberBatch(batchId, file) {
  const id = String(batchId || "");
  if (!id) return;
  const store = readBatchStore();
  store[id.slice(-8)] = {
    batch_id: id,
    file: String(file || ""),
    saved_at: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(BATCH_STORE_KEY, JSON.stringify(store));
  } catch (e) {
    /* 本机存储不可用时，当前批次仍可从本次操作结果撤销。 */
  }
}

function batchKey(qid) {
  const parts = String(qid || "").split("-");
  return parts.length >= 2 ? parts.slice(0, 2).join("-") : String(qid || "");
}

function importedAt(value) {
  if (!value) return "";
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (number) => String(number).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function operationText(result, action = "删除") {
  if (!result) return "";
  const success = Math.max(0, Number(result.ok) || 0);
  const rejected = (result.forbidden || []).length;
  const failed = (result.failed || []).length;
  const parts = [`成功 ${success} 道`];
  if (rejected) parts.push(`被拒 ${rejected} 道（这些题不是你导入的）`);
  if (failed) parts.push(`失败 ${failed} 道`);
  return `${action}结果：${parts.join("，")}`;
}

export default function MyBankPanel({
  onClose, initialView = "list", onChanged,
}) {
  const { user, toast } = useApp();
  const [view, setView] = useState(initialView === "import" ? "import" : "list");
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [undoGroup, setUndoGroup] = useState(null);
  const [busy, setBusy] = useState(false);
  const [resultText, setResultText] = useState("");
  const [batchStore, setBatchStore] = useState(readBatchStore);
  const [hidden, setHidden] = useState([]);
  const [hiddenLoading, setHiddenLoading] = useState(true);
  const [hiddenError, setHiddenError] = useState("");
  const [hiddenTick, setHiddenTick] = useState(0);

  const loadQuestions = async () => {
    setLoading(true);
    try {
      const data = await api.mybankQuestions();
      setItems(Array.isArray(data.items) ? data.items : []);
      setError("");
      setBatchStore(readBatchStore());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQuestions();
  }, []);

  useEffect(() => {
    const onAutoRefresh = () => {
      loadQuestions();
      setHiddenTick((value) => value + 1);
    };
    window.addEventListener(QBANK_AUTO_REFRESH_EVENT, onAutoRefresh);
    return () => window.removeEventListener(QBANK_AUTO_REFRESH_EVENT, onAutoRefresh);
  }, []);

  useEffect(() => {
    let alive = true;
    if (!user) {
      setHidden([]);
      setHiddenLoading(false);
      return () => { alive = false; };
    }
    setHiddenLoading(true);
    setHiddenError("");
    api.profile(user.user_id)
      .then((profile) => {
        if (!alive) return;
        setHidden(Array.isArray(profile.hidden) ? profile.hidden : []);
      })
      .catch((e) => {
        if (alive) setHiddenError(e.message);
      })
      .finally(() => {
        if (alive) setHiddenLoading(false);
      });
    return () => { alive = false; };
  }, [user, hiddenTick]);

  const groups = useMemo(() => {
    const map = new Map();
    (items || []).forEach((question) => {
      const key = batchKey(question.id);
      if (!map.has(key)) {
        map.set(key, {
          key,
          items: [],
          createdAt: question.created_at || "",
          source: question.source || "",
        });
      }
      const group = map.get(key);
      group.items.push(question);
      if (String(question.created_at || "") > group.createdAt) {
        group.createdAt = question.created_at || "";
      }
      if (!group.source && question.source) group.source = question.source;
    });
    const ordered = Array.from(map.values()).sort(
      (left, right) => String(right.createdAt).localeCompare(String(left.createdAt)),
    );
    return ordered.map((group, index) => {
      const saved = batchStore[group.key.slice(4)] || {};
      return {
        ...group,
        number: ordered.length - index,
        batchId: saved.batch_id || "",
        file: saved.file || group.source || "原文件",
      };
    });
  }, [items, batchStore]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const allSelected = items.length > 0 && items.every((item) => selectedSet.has(item.id));

  const toggleOne = (qid) => {
    setSelected((current) => (
      current.includes(qid) ? current.filter((value) => value !== qid) : [...current, qid]
    ));
  };

  const toggleAll = () => {
    setSelected(allSelected ? [] : items.map((item) => item.id));
  };

  const deleteSelected = async () => {
    if (busy || selected.length === 0) return;
    setConfirmDelete(false);
    setBusy(true);
    setResultText("");
    try {
      const result = await api.mybankDelete(selected);
      setSelected([]);
      await loadQuestions();
      setResultText(operationText(result, "删除"));
      onChanged?.();
    } catch (e) {
      setResultText(`删除失败：${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  const undoBatch = async () => {
    if (!undoGroup?.batchId || busy) return;
    const target = undoGroup;
    setUndoGroup(null);
    setBusy(true);
    setResultText("");
    try {
      const result = await api.mybankUndoBatch(target.batchId);
      await loadQuestions();
      const rejected = (result.forbidden || []).length;
      const failed = (result.failed || []).length;
      const parts = [`撤销结果：成功 ${Number(result.ok) || 0} 道`];
      if (rejected) parts.push(`被拒 ${rejected} 道`);
      if (failed) parts.push(`失败 ${failed} 道`);
      setResultText(parts.join("，"));
      onChanged?.();
    } catch (e) {
      setResultText(`撤销失败：${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  const restoreHidden = async (qid) => {
    try {
      await api.unhideQuestion(qid, user.user_id);
      setHidden((current) => current.filter((item) => item.id !== qid));
      toast("已恢复显示");
      onChanged?.();
    } catch (e) {
      toast(e.message);
    }
  };

  const handleImportDone = async (result) => {
    const fileName = String(result?.file || "原文件");
    if (result?.batch_id) rememberBatch(result.batch_id, fileName);
    setBatchStore(readBatchStore());
    await loadQuestions();
    onChanged?.();
  };

  const goImport = () => setView("import");

  return (
    <Modal
      title={view === "import" ? "" : "修改我的题库"}
      onClose={onClose}
      width={view === "import" ? 1240 : 760}
    >
      {view === "import" ? (
        <AdminImport
          mode="student"
          onDone={handleImportDone}
          onClose={() => setView("list")}
        />
      ) : (
        <>
          {resultText && (
            <div className="notice" style={{ margin: "0 0 14px" }} role="status">
              {resultText}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <label className="write-row">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={!items.length} />
              {allSelected ? "取消全选" : "全选"}
            </label>
            <span className="dim xs">已选 <span className="num">{selected.length}</span> 道</span>
            <button
              type="button"
              className="btn btn-sm btn-bad"
              disabled={selected.length === 0 || busy}
              onClick={() => setConfirmDelete(true)}
            >
              删除选中的
            </button>
            <button type="button" className="btn btn-sm" style={{ marginLeft: "auto" }} onClick={goImport}>
              导入我的题
            </button>
          </div>

          {loading && <div className="loading" style={{ marginTop: 16 }}>正在读取题库…</div>}
          {error && (
            <div className="notice" style={{ marginTop: 16, borderLeftColor: "var(--bad)" }}>
              {error}
              <button type="button" className="btn btn-sm" style={{ marginLeft: 10 }} onClick={loadQuestions}>
                重试
              </button>
            </div>
          )}
          {!loading && !error && items.length === 0 && (
            <div className="empty" style={{ marginTop: 16 }}>
              <div>还没有自己导入的题</div>
              <button type="button" className="btn btn-primary" style={{ marginTop: 12 }} onClick={goImport}>
                去导入
              </button>
            </div>
          )}

          {!loading && !error && groups.map((group) => (
            <section key={group.key} style={{ marginTop: 18 }}>
              <div className="side-title" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span>第 {group.number} 批 · {group.file} · {group.items.length} 道</span>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  style={{ marginLeft: "auto" }}
                  disabled={!group.batchId || busy}
                  title={group.batchId ? "" : "这个旧批次没有本机记录，暂时无法撤销"}
                  onClick={() => setUndoGroup(group)}
                >
                  撤销这一批
                </button>
              </div>
              <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
                {group.items.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                      padding: "9px 8px",
                      borderBottom: "1px solid var(--line)",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedSet.has(item.id)}
                      onChange={() => toggleOne(item.id)}
                      aria-label={`选择 ${item.id}`}
                    />
                    <DifficultyBar level={item.level} />
                    <span className="xs num dim">{item.id}</span>
                    <span className="xs dim" style={{ flex: "1 1 220px", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      <Formula text={item.stem} />
                    </span>
                    <span className="tag">{item.kp_main || "未打标"}</span>
                    <span className="xs dim">{importedAt(item.created_at)}</span>
                  </div>
                ))}
              </div>
            </section>
          ))}

          <div className="rule" style={{ margin: "28px 0 20px" }} />
          <div className="side-title">我折叠的题</div>
          {hiddenLoading && <div className="loading" style={{ marginTop: 8 }}>正在读取折叠列表…</div>}
          {!hiddenLoading && hiddenError && (
            <div className="notice" style={{ marginTop: 8, borderLeftColor: "var(--bad)" }}>
              {hiddenError}
              <button
                type="button"
                className="btn btn-sm"
                style={{ marginLeft: 10 }}
                onClick={() => setHiddenTick((value) => value + 1)}
              >
                重试
              </button>
            </div>
          )}
          {!hiddenLoading && !hiddenError && hidden.length === 0 && (
            <div className="dim sm" style={{ marginTop: 8 }}>没有折叠的题。</div>
          )}
          {!hiddenLoading && !hiddenError && hidden.map((item) => (
            <div
              key={item.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "10px 0",
                borderBottom: "1px solid var(--line)",
              }}
            >
              <DifficultyBar level={item.level} />
              <span className="xs num dim">{item.id}</span>
              <span className="xs dim" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                <Formula text={item.stem} />
              </span>
              <button type="button" className="btn btn-sm" onClick={() => restoreHidden(item.id)}>
                恢复
              </button>
            </div>
          ))}
        </>
      )}

      {confirmDelete && (
        <Modal title="删除选中的题" onClose={() => setConfirmDelete(false)} width={480}>
          <p className="sm" style={{ marginTop: 0, color: "var(--ink-2)" }}>
            删除自己导入的题不会影响别人，删完这道题的相关记录也会一起清掉。
          </p>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
            <button type="button" className="btn btn-quiet" onClick={() => setConfirmDelete(false)}>
              取消
            </button>
            <button type="button" className="btn btn-bad" onClick={deleteSelected} disabled={busy}>
              确认删除 {selected.length} 道
            </button>
          </div>
        </Modal>
      )}

      {undoGroup && (
        <Modal title="撤销这一批" onClose={() => setUndoGroup(null)} width={480}>
          <p className="sm" style={{ marginTop: 0, color: "var(--ink-2)" }}>
            撤销第 {undoGroup.number} 批会删除这一批还剩的 {undoGroup.items.length} 道题，相关记录也会一起清掉。
          </p>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
            <button type="button" className="btn btn-quiet" onClick={() => setUndoGroup(null)}>
              取消
            </button>
            <button type="button" className="btn btn-bad" onClick={undoBatch} disabled={busy}>
              确认撤销
            </button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
