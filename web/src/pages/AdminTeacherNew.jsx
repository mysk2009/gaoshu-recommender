import React, { useState } from "react";
import { Link } from "react-router-dom";
import * as api from "../lib/api";
import { getAdminToken } from "../lib/store";

export default function AdminTeacherNew() {
  const [form, setForm] = useState({ nickname: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setMessage("");
    if (!form.nickname.trim() || !form.password.trim()) {
      setMessage("昵称和初始密码都要填");
      return;
    }
    setBusy(true);
    try {
      const result = await api.createTeacher(
        form.nickname.trim(),
        form.password.trim(),
        getAdminToken(),
      );
      setMessage(`已建：${result.nickname}（角色 ${result.role}）`);
      setForm({ nickname: "", password: "" });
    } catch (error) {
      setMessage(error?.message || "建号失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-tool-page">
      <Link className="admin-tool-back" to="/admin/import">← 返回导入页</Link>
      <section className="admin-tool-card">
        <h1>新建教师账号</h1>
        <p>教师不开放自助注册。建完把昵称和初始密码给老师，他自己去登录页登录。</p>
        <form className="admin-tool-form" onSubmit={submit}>
          <label className="field">
            <span>昵称</span>
            <input
              className="input"
              value={form.nickname}
              onChange={(event) => setForm({ ...form, nickname: event.target.value })}
            />
          </label>
          <label className="field">
            <span>初始密码</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "创建中…" : "建号"}
          </button>
        </form>
        {message && (
          <div className={`admin-tool-message ${message.startsWith("已建") ? "is-ok" : "is-error"}`}>
            {message}
          </div>
        )}
      </section>
    </div>
  );
}
