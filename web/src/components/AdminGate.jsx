import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import * as api from "../lib/api";
import { getAdminToken, setAdminToken, subscribeAdmin } from "../lib/store";
import { useApp } from "../App";

/**
 * 运营页的门：没有管理员口令就进不去。
 * 口令不是"填了就算"，要打一次只读接口验过才放行（错的当场打回）。
 */
export default function AdminGate({ children, adminOnly = false }) {
  const { toast, user } = useApp();
  const [token, setToken] = useState(getAdminToken());
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [checked, setChecked] = useState(!token);
  const [checking, setChecking] = useState(!!token);

  useEffect(() => subscribeAdmin(() => {
    const next = getAdminToken();
    setToken(next);
    setInput("");
    setErr("");
    if (!next) {
      setChecked(true);
      setChecking(false);
    }
  }), []);

  useEffect(() => {
    if (!token) {
      setChecked(true);
      setChecking(false);
      return;
    }
    let alive = true;
    setChecking(true);
    api.adminQueue(token)
      .then(() => { if (alive) { setChecked(true); setErr(""); } })
      .catch((e) => {
        if (alive) {
          setAdminToken("");
          setToken("");
          setChecked(false);
          setErr(e && e.message ? e.message : "口令已失效");
        }
      })
      .finally(() => { if (alive) setChecking(false); });
    return () => { alive = false; };
  }, [token]);

  const submit = async () => {
    const t = input.trim();
    if (!t) { setErr("先把口令填上"); return; }
    setBusy(true); setErr("");
    try {
      await api.adminQueue(t);
      setAdminToken(t);
      setToken(t);
      setInput("");
      setChecked(true);
      toast("管理员模式已开");
    } catch (e) {
      setErr(e && e.message ? e.message : "口令不对");
    } finally {
      setBusy(false);
    }
  };

  // 老师本人可以直接进（后端只放行「导入 / 审批 / 改自己班的题库」，
  // 全局推题和全局下架仍然只认管理员口令，老师拿不到这条路）
  if (user?.role === "teacher") {
    if (!adminOnly) return children;
    return (
      <div className="container-narrow" style={{ paddingTop: "12vh" }}>
        <div className="label">运营</div>
        <h1 className="h1" style={{ marginTop: 6 }}>这一页只有管理员能进</h1>
        <p className="lead" style={{ marginTop: 8, maxWidth: 460 }}>
          导入题目、审批题目在「导入题库」和「审核队列」里都能用。
          更换管理员口令、新建教师账号属于管理员操作。
        </p>
        <div style={{ display: "flex", gap: 8, marginTop: 24 }}>
          <Link className="btn btn-primary" to="/admin/import">去导入题库</Link>
          <Link className="btn btn-quiet" to="/teacher">回教师页</Link>
        </div>
      </div>
    );
  }
  if (token && checked) return children;

  return (
    <div className="container-narrow" style={{ paddingTop: "12vh" }}>
      <div className="label">运营</div>
      <h1 className="h1" style={{ marginTop: 6 }}>需要管理员口令</h1>
      {checking ? (
        <div className="loading">正在校验已保存的口令…</div>
      ) : (
        <>
      <div style={{ display: "flex", gap: 8, marginTop: 24, maxWidth: 460 }}>
        <input
          className="input" type="password" placeholder="管理员口令" value={input}
          autoComplete="new-password"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          autoFocus
        />
        <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>
          {busy ? "校验中…" : "进入"}
        </button>
      </div>
      {err && (
        <div className="notice" style={{ marginTop: 16, maxWidth: 460, borderLeftColor: "var(--bad)" }}>
          {err}
        </div>
      )}
      <p className="dim xs" style={{ marginTop: 16, maxWidth: 460 }}>
        学生不需要口令：题库、练习、档案、导出都是公开的，只有「运营」要口令。
      </p>
        </>
      )}
    </div>
  );
}
