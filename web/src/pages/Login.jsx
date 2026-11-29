import React, { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import { prevPath } from "../lib/store";
import { loginWithTeacherCloudFallback } from "../lib/teacherCloud";

export default function Login() {
  const { doLogin, toast, authExpired } = useApp();
  const nav = useNavigate();
  const loc = useLocation();
  const [mode, setMode] = useState("login");
  const [nickname, setNickname] = useState("");
  const [password, setPassword] = useState("");
  const [classCode, setClassCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = mode === "login"
        ? await loginWithTeacherCloudFallback(nickname.trim(), password, api.login)
        : await api.register(nickname.trim(), password, classCode.trim());
      const cloudSession = r.auth_source === "teacher_cloud"
        ? {
          auth_source: r.auth_source,
          auth_expires_at: r.auth_expires_at,
          cloud_base: r.cloud_base,
        }
        : {};
      doLogin({
        user_id: r.user_id, nickname: r.nickname, role: r.role, token: r.token, ...cloudSession,
      });
      toast(mode === "login" ? "登录好了" : "注册好了，直接能用");
      // 登录/注册完成后一律进首页。题库只是其中一项功能，不该当落地页；
      // 靠「上一个访问过的页面」猜落点会把从题库点登录的人又送回题库。
      nav("/home", { replace: true });
    } catch (e2) {
      setErr(e2.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="container-form">
      <div className="label">{mode === "login" ? "登录" : "注册"}</div>
      <h1 className="h1" style={{ marginTop: 6, fontSize: 28 }}>
        {mode === "login" ? "回到你的档案" : "开一个账号"}
      </h1>
      <p className="sm muted" style={{ marginTop: 8 }}>
        只要昵称和密码。不要学号、手机号、邮箱，也不做实名。
      </p>
      {(authExpired || (loc.state && loc.state.authExpired)) && (
        <div className="notice" style={{ marginTop: 16, borderLeftColor: "var(--bad)" }}>
          登录已失效，请重新登录。
        </div>
      )}

      <div style={{ display: "flex", gap: 4, marginTop: 24, borderBottom: "1px solid var(--line)" }}>
        {[["login", "登录"], ["register", "注册"]].map(([k, label]) => (
          <button
            key={k} type="button" onClick={() => { setMode(k); setErr(""); }}
            style={{
              background: "none", border: 0, padding: "8px 12px", cursor: "pointer",
              fontSize: "var(--sm)", color: mode === k ? "var(--ink)" : "var(--ink-3)",
              borderBottom: mode === k ? "2px solid var(--accent)" : "2px solid transparent",
              marginBottom: -1,
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <form onSubmit={submit} style={{ marginTop: 24 }}>
        <div className="field">
          <label htmlFor="n">昵称</label>
          <input id="n" className="input" value={nickname} onChange={(e) => setNickname(e.target.value)}
            placeholder="两个字以上" autoComplete="username" />
        </div>
        <div className="field">
          <label htmlFor="p">密码</label>
          <input id="p" className="input" type="password" value={password}
            onChange={(e) => setPassword(e.target.value)} placeholder="四位以上" autoComplete="current-password" />
        </div>
        {mode === "register" && (
          <div className="field">
            <label htmlFor="c">班级码（选填）</label>
            <input id="c" className="input" value={classCode} onChange={(e) => setClassCode(e.target.value)}
              placeholder="有就填，没有也能用" />
            <div className="dim xs">老师给的码填这里就归到那个班；不填就是个人使用，功能一样。</div>
          </div>
        )}

        {err && <div className="notice" style={{ borderLeftColor: "var(--bad)", marginBottom: 12 }}>{err}</div>}

        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy}>
          {busy ? "稍等…" : mode === "login" ? "登录" : "注册并开始"}
        </button>
      </form>

      <p className="dim xs" style={{ marginTop: 16 }}>
        继续即表示同意 <Link to="/about" style={{ color: "var(--accent)" }}>免责声明</Link>。
      </p>
    </div>
  );
}
