import React, { useState } from "react";
import { Link } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import Modal from "../components/Modal";

/**
 * 发布到所有人（管理员专属）。
 *
 * 和「发布本班改动」的区别：不要班级码，直接把本机相对官方基础库的全部改动
 * 推到云端全局通道，所有班级的所有人下次同步都会应用。
 * 教师没有全局发布资格，所以这个页面挂在 AdminGate adminOnly 下面。
 */
export default function AdminPublish() {
  const { toast } = useApp();
  const [cloudToken, setCloudToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState("");
  const [last, setLast] = useState(null);

  const doPublish = async () => {
    setConfirm(false);
    const token = cloudToken.trim();
    if (!token) {
      setErr("先填云端管理员口令");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const result = await api.qbankPublishGlobal({
        cloud_base: api.DEFAULT_SYNC_ADDRESS,
        cloud_admin_token: token,
      });
      setLast(result);
      if (Number(result?.published) > 0) {
        toast(`已推给所有人 ${Number(result.published)} 处改动（云端编号 ${Number(result.seq_max) || 0}）`);
        setCloudToken("");
      } else {
        toast(result?.message || "没有需要发布的改动");
      }
    } catch (e) {
      setErr(e.message || "这次没推成功");
    } finally {
      setBusy(false);
    }
  };

  const counts = last?.counts || null;

  return (
    <div className="container-narrow" style={{ paddingBottom: 60 }}>
      <div className="label">管理员</div>
      <h1 className="h1" style={{ marginTop: 8 }}>发布到所有人</h1>
      <p className="lead" style={{ marginTop: 10, maxWidth: 620 }}>
        把本机相对官方基础库的全部改动一次推到云端，<strong>所有班级的所有人</strong>下次同步都会被覆盖成这台机器的版本。
        学生自己导入的题不会被推出去；老师只能发自己的班，没有这个入口。
      </p>

      <div className="rule" style={{ margin: "26px 0" }} />

      <div className="field" style={{ maxWidth: 420 }}>
        <label htmlFor="cloud-admin-token">云端管理员口令</label>
        <input
          id="cloud-admin-token"
          className="input"
          type="password"
          value={cloudToken}
          onChange={(e) => setCloudToken(e.target.value)}
          placeholder="只用于这一次推送，不会保存"
          autoComplete="off"
        />
        <div className="dim xs" style={{ marginTop: 6 }}>
          这是云端的口令，不是本机的管理员口令。填完点发布就生效，不会写进任何配置。
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 18, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-bad"
          onClick={() => setConfirm(true)}
          disabled={busy || !cloudToken.trim()}
        >
          {busy ? "正在推送…" : "发布到所有人"}
        </button>
        <Link className="btn btn-quiet" to="/admin/import">回导入题库</Link>
      </div>

      {err && (
        <div className="notice" role="alert" style={{ marginTop: 16, maxWidth: 560, borderLeftColor: "var(--bad)" }}>
          {err}
        </div>
      )}

      {last && Number(last.published) > 0 && (
        <div className="notice" style={{ marginTop: 16, maxWidth: 560 }}>
          这次推上去 {Number(last.published)} 处
          {counts ? `（新增 ${Number(counts.add) || 0}、改了 ${Number(counts.update) || 0}、下架 ${Number(counts.remove) || 0}）` : ""}
          ，云端编号 {Number(last.seq_max) || 0}。学生下次打开题库就会同步到。
        </div>
      )}
      {last && Number(last.published) === 0 && (
        <div className="notice" style={{ marginTop: 16, maxWidth: 560 }}>
          {last.message || "没有需要发布的改动"}
        </div>
      )}

      {confirm && (
        <Modal title="发布到所有人" onClose={() => setConfirm(false)} width={480}>
          <div className="sm" style={{ lineHeight: 1.85 }}>
            这会把本机相对官方基础库的全部改动推给<strong>所有班级的所有人</strong>，
            他们下次同步就会被覆盖成这台机器的版本。
          </div>
          <div className="sm" style={{ marginTop: 10 }}>
            推上去不能一键撤回，要改回去只能再推一版。学生自己导入的题不会被推出去。
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
            <button type="button" className="btn btn-bad" onClick={doPublish}>
              确定推给所有人
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setConfirm(false)}>
              取消
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
