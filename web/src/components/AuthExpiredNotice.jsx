import React from "react";
import { Link } from "react-router-dom";

export default function AuthExpiredNotice({ detail = "请重新登录后继续。" }) {
  return (
    <div className="container-narrow" style={{ textAlign: "center" }}>
      <div className="label">登录状态</div>
      <h1 className="h1" style={{ marginTop: 8 }}>登录已失效，请重新登录</h1>
      <p className="lead" style={{ marginTop: 10 }}>{detail}</p>
      <Link to="/login" className="btn btn-primary btn-lg" style={{ marginTop: 24 }}>去登录</Link>
    </div>
  );
}
