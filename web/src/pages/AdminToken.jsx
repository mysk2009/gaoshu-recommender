import React, { useState } from "react";
import { Link } from "react-router-dom";
import * as api from "../lib/api";
import { getAdminToken, setAdminToken } from "../lib/store";

export default function AdminToken() {
  const [token, setTokenState] = useState(getAdminToken());
  const [form, setForm] = useState({
    old: getAdminToken(),
    next: "",
    confirm: "",
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setMessage("");
    if (!token.trim() || !form.old.trim()) {
      setMessage("旧口令不能为空");
      return;
    }
    if (form.next !== form.confirm) {
      setMessage("两次输入的新口令不一致");
      return;
    }
    setBusy(true);
    try {
      await api.adminRotateToken(form.old, form.next, token.trim());
      setAdminToken(form.next);
      setTokenState(form.next);
      setForm({ old: form.next, next: "", confirm: "" });
      setMessage("新口令已保存到这台电脑，所有端口和副本都用这一把。");
    } catch (error) {
      setMessage(error?.message || "修改失败");
    } finally {
      setBusy(false);
    }
  };

  const ok = message.startsWith("新口令已保存");

  return (
    <div className="admin-tool-page">
      <Link className="admin-tool-back" to="/admin/import">← 返回导入页</Link>
      <section className="admin-tool-card">
        <h1>修改管理员口令</h1>
        <p>改动立即生效；下次进入管理页请使用新口令。</p>
        <form className="admin-tool-form" onSubmit={submit}>
          <label className="field">
            <span>旧口令</span>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              value={form.old}
              onChange={(event) => setForm({ ...form, old: event.target.value })}
            />
          </label>
          <label className="field">
            <span>新口令</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={form.next}
              onChange={(event) => setForm({ ...form, next: event.target.value })}
            />
          </label>
          <label className="field">
            <span>确认新口令</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={form.confirm}
              onChange={(event) => setForm({ ...form, confirm: event.target.value })}
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "修改中…" : "确认修改"}
          </button>
        </form>
        {message && (
          <div className={`admin-tool-message ${ok ? "is-ok" : "is-error"}`}>
            {message}
          </div>
        )}
      </section>
    </div>
  );
}
