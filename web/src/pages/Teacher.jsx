import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import { getAdminToken, getCloudBoardCreds, getCloudSyncLast, getSyncSettings, setCloudBoardCreds, setCloudSyncLast, prevPath } from "../lib/store";
import Modal from "../components/Modal";
import DifficultyBar from "../components/DifficultyBar";
import Formula from "../components/Formula";
import AuthExpiredNotice from "../components/AuthExpiredNotice";
import StudentRoster from "../components/StudentRoster";
import DropdownMenu from "../components/DropdownMenu";
import ReviewList from "../components/ReviewList";
import QuestionImages from "../components/QuestionImages";
import QuestionPreviewModal from "../components/QuestionPreviewModal";

function resolveCloudBoardBase(...candidates) {
  for (const candidate of candidates) {
    const base = api.normalizeSyncAddress(candidate);
    if (base) return base;
  }
  return "";
}

const CLOUD_CLASS_CODE_MAX = 20;
const CLOUD_SUFFIX_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function withRandomCloudSuffix(classCode) {
  const current = String(classCode || "").trim();
  const prefix = current.slice(0, CLOUD_CLASS_CODE_MAX - 2);
  let suffix = "";
  for (let i = 0; i < 2; i += 1) {
    suffix += CLOUD_SUFFIX_CHARS[Math.floor(Math.random() * CLOUD_SUFFIX_CHARS.length)];
  }
  return `${prefix}${suffix}`;
}

function rosterCountLabel(item) {
  const count = Number(item?.roster);
  if (item?.roster !== undefined && item?.roster !== null && Number.isFinite(count)) {
    return `名单 ${count} 人`;
  }
  return "名单见下方名单区";
}

function Editor({ id, onClose, onSaved, onSave, userToken }) {
  const { toast } = useApp();
  const [q, setQ] = useState(null);
  const [form, setForm] = useState({});
  const [logs, setLogs] = useState([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const headers = () => api.editorHeaders(getAdminToken(), userToken);

  useEffect(() => {
    api.question(id).then((d) => {
      setQ(d);
      setForm({
        stem: d.stem, answer: d.answer, solution: (d.solution || []).join("\n"),
        kp_main: d.kp_main || "", level: d.level, source: d.source || "",
      });
    }).catch((e) => setMsg(e.message));
    api.editLogs(id, headers()).then((r) => setLogs(r.items || [])).catch(() => setLogs([]));
  }, [id]);

  const save = async () => {
    setBusy(true); setMsg("");
    try {
      await api.patchQuestion(id, {
        stem: form.stem, answer: form.answer,
        solution: form.solution.split("\n").map((s) => s.trim()).filter(Boolean),
        kp_main: form.kp_main || null, level: Number(form.level),
        source: form.source || null,
      }, headers());
      if (onSave) await onSave();
      setMsg("已更新，学生那头立刻生效；本次改动已记录");
      toast("已保存");
      api.editLogs(id, headers()).then((r) => setLogs(r.items || []));
      onSaved && onSaved();
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };

  const offline = async () => {
    setBusy(true); setMsg("");
    try {
      await api.offlineQuestion(id, headers());
      setMsg("已下架：学生看不到，随时能恢复");
      toast("已下架");
      onSaved && onSaved();
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };

  const rollback = async (logId) => {
    try {
      await api.rollbackQuestion(id, logId, headers());
      toast("已回滚");
      api.editLogs(id, headers()).then((r) => setLogs(r.items || []));
      onSaved && onSaved();
    } catch (e) { toast(e.message); }
  };

  if (!q) return <Modal title="这道题" onClose={onClose} width={720}><div className="loading">读取中…</div></Modal>;

  return (
    <Modal title={`改题 · ${q.id}`} onClose={onClose} width={720}>
      <div className="field">
        <label>题干（LaTeX 用 $…$）</label>
        <textarea className="textarea" rows={4} value={form.stem} onChange={(e) => setForm({ ...form, stem: e.target.value })} />
      </div>
      <div className="field">
        <label>答案</label>
        <input className="input" value={form.answer} onChange={(e) => setForm({ ...form, answer: e.target.value })} />
      </div>
      <div className="field">
        <label>解析（一行一步）</label>
        <textarea className="textarea" rows={4} value={form.solution} onChange={(e) => setForm({ ...form, solution: e.target.value })} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 100px 1fr", gap: 12 }}>
        <div className="field">
          <label>知识点</label>
          <input className="input" value={form.kp_main} onChange={(e) => setForm({ ...form, kp_main: e.target.value })} />
        </div>
        <div className="field">
          <label>难度 0–5</label>
          <input className="input" type="number" min={0} max={5} value={form.level}
            onChange={(e) => setForm({ ...form, level: e.target.value })} />
        </div>
        <div className="field">
          <label>出处</label>
          <input className="input" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} />
        </div>
      </div>

      {msg && <div className="notice notice-accent" style={{ marginBottom: 12 }}>{msg}</div>}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>保存并立即生效</button>
        <button type="button" className="btn btn-bad" onClick={offline} disabled={busy}>下架这道题</button>
      </div>

      <div className="rule" style={{ margin: "20px 0 12px" }} />
      <div className="side-title">改动记录</div>
      {logs.length === 0 && <div className="dim xs">还没有改动。</div>}
      {logs.map((l) => (
        <div key={l.id} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
          <span className="xs dim num" style={{ minWidth: 128 }}>{l.created_at}</span>
          <span className="xs" style={{ color: "var(--ink-2)" }}>{l.role === "admin" ? "管理员" : `教师 #${l.actor}`} 改了 {l.fields.join("、")}</span>
          <button type="button" className="btn btn-sm btn-quiet" style={{ marginLeft: "auto" }} onClick={() => rollback(l.id)}>回滚</button>
        </div>
      ))}
    </Modal>
  );
}

const ROSTER_STATUS = {
  ok: { label: "可导入", className: "is-ok" },
  auto_no: { label: "自动生成学号", className: "is-auto" },
  warn_same_name: { label: "重名提醒", className: "is-warn" },
  dup_in_file: { label: "学号重复", className: "is-dup" },
  dup_in_db: { label: "与库内重复", className: "is-db" },
  invalid: { label: "格式不对", className: "is-bad" },
};

function rosterStatus(row) {
  if (row.status !== "invalid") {
    return ROSTER_STATUS[row.status] || { label: "待确认", className: "is-dup" };
  }
  if ((row.reason || "").includes("学号为空")) {
    return { label: "学号为空", className: "is-bad" };
  }
  if ((row.reason || "").includes("姓名为空")) {
    return { label: "姓名为空", className: "is-bad" };
  }
  return ROSTER_STATUS.invalid;
}

function cloudSyncTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const QBANK_REPORT_LABELS = {
  kp_wrong: "知识点不对",
  answer_wrong: "答案不对",
  stem_broken: "题干缺字",
  image_wrong: "配图不对",
  other: "其它",
};

function teacherQbankCloudSettings(current, cloudCode, cloudSecret) {
  const saved = getCloudBoardCreds();
  const localCodes = [current?.code, current?.cloud_code].filter(Boolean);
  const savedMatches = saved.classCode && localCodes.includes(saved.classCode);
  return {
    base: resolveCloudBoardBase(saved.base, api.DEFAULT_SYNC_ADDRESS),
    classCode: String(
      (savedMatches ? saved.classCode : "")
      || cloudCode
      || current?.cloud_code
      || current?.code
      || "",
    ).trim().toUpperCase(),
    secret: String(
      (savedMatches ? saved.secret : "")
      || cloudSecret
      || current?.cloud_secret
      || saved.secret
      || "",
    ).trim(),
  };
}

function QbankPublishBlock({ current, classes = [], cloudCode, cloudSecret, user, toast, refreshKey = 0 }) {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const [publishTo, setPublishTo] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  // 要发给哪个班：默认当前页面的班；老师带好几个班时可以在这里直接换
  const targets = classes.length ? classes : (current ? [current] : []);
  useEffect(() => {
    setPublishTo((prev) => {
      if (prev && targets.some((item) => item.code === prev)) return prev;
      return current?.code || targets[0]?.code || "";
    });
  }, [current?.code, classes.length]);
  const target = targets.find((item) => item.code === publishTo) || current || targets[0] || null;

  useEffect(() => {
    if (!user || !target?.code) {
      setPending(null);
      setError("");
      return undefined;
    }
    let alive = true;
    setPending(null);
    setError("");
    api.qbankPending(target.code)
      .then((result) => {
        if (alive) setPending(result);
      })
      .catch((requestError) => {
        if (alive) setError(requestError.message || "改动读取失败");
      });
    return () => { alive = false; };
  }, [user?.user_id, target?.code, tick, refreshKey]);

  const counts = pending?.counts || { add: 0, update: 0, remove: 0, total: 0 };
  const total = Number(counts.total) || 0;
  const summary = total > 0
    ? `还有 ${total} 处改动没发布（新题 ${Number(counts.add) || 0}、改了 ${Number(counts.update) || 0}、下架 ${Number(counts.remove) || 0}）`
    : "当前没有要发布的改动";

  const publish = () => {
    if (!target || publishing || total === 0) return;
    setConfirmOpen(true);
  };

  const doPublish = async () => {
    setConfirmOpen(false);
    if (!target || publishing) return;
    const settings = teacherQbankCloudSettings(target, cloudCode, cloudSecret);
    if (!settings.base || !settings.classCode || !settings.secret) {
      setError("先填班级码和口令");
      return;
    }
    setPublishing(true);
    setError("");
    try {
      const result = await api.qbankPublishNow({
        cloud_base: settings.base,
        class_code: settings.classCode,
        secret: settings.secret,
      });
      if (Number(result?.published) > 0) {
        toast(`已发布 ${Number(result.published)} 处改动（云端编号 ${Number(result.seq_max) || 0}）`);
      } else {
        toast(result?.message || "没有需要发布的新改动");
      }
      setTick((value) => value + 1);
    } catch (requestError) {
      toast(requestError.message || "这次没发布成功，稍后再试");
    } finally {
      setPublishing(false);
    }
  };

  const publishAll = async () => {
    if (bulkBusy || targets.length === 0) return;
    setBulkBusy(true);
    const lines = [];
    for (const item of targets) {
      const settings = teacherQbankCloudSettings(item, cloudCode, cloudSecret);
      if (!settings.base || !settings.classCode || !settings.secret) {
        lines.push(`${item.name}：还没填云端口令，跳过`);
        continue;
      }
      try {
        const result = await api.qbankPublishNow({
          cloud_base: settings.base,
          class_code: settings.classCode,
          secret: settings.secret,
        });
        lines.push(`${item.name}：${Number(result?.published) || 0} 处`);
      } catch (requestError) {
        lines.push(`${item.name}：没发成功`);
      }
    }
    toast(`发布完成 — ${lines.join("；")}`);
    setBulkBusy(false);
    setTick((value) => value + 1);
  };

  if (!target) {
    return (
      <section aria-labelledby="qbank-publish-title">
        <h2 className="h3" id="qbank-publish-title">发布本班改动</h2>
        <div className="sm" style={{ marginTop: 6, color: "var(--ink-2)", lineHeight: 1.6 }}>
          你对题库做的所有改动（新增、修改、<strong>删除已发过的题</strong>）都在这里一次性发给本班。
        </div>
        <div className="sm" style={{ marginTop: 8 }}>
          还没有班级。先去教师首页建一个班，再回来发布。
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="qbank-publish-title">
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h2 className="h3" id="qbank-publish-title">发布本班改动</h2>
        <span
          className="tag"
          aria-live="polite"
          style={{ background: "var(--accent-wk)", color: "var(--accent)", fontWeight: 650 }}
        >
          {pending === null
            ? (error ? "· 读取失败" : "· 正在读取")
            : total > 0 ? `· ${total} 处待发` : "· 当前没有要发布的改动"}
        </span>
      </div>
      <div className="sm" style={{ marginTop: 6, color: "var(--ink-2)", lineHeight: 1.6 }}>
        你对题库做的所有改动（新增、修改、<strong>删除已发过的题</strong>）都在这里一次性发给本班。
      </div>
      {targets.length > 1 && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
          <span className="sm">发给</span>
          <select
            className="select"
            style={{ maxWidth: 200 }}
            value={target.code}
            onChange={(event) => setPublishTo(event.target.value)}
            aria-label="选择要发布的班级"
          >
            {targets.map((item) => (
              <option key={item.code} value={item.code}>{item.name}</option>
            ))}
          </select>
        </div>
      )}
      <div className="sm" style={{ marginTop: 8 }}>
        {pending === null
          ? (error ? "未发布的改动读取失败" : "正在读取未发布的改动…")
          : summary}
      </div>
      {(total > 0 || targets.length > 1) && (
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          {total > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={publish}
              disabled={publishing || bulkBusy}
            >
              {publishing ? "正在发布…" : targets.length > 1 ? "发布到这个班" : "发布到云端"}
            </button>
          )}
          {targets.length > 1 && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={publishAll}
              disabled={publishing || bulkBusy}
            >
              {bulkBusy ? "正在发布…" : `发给全部 ${targets.length} 个班`}
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="notice" role="alert" style={{ marginTop: 12, borderLeftColor: "var(--bad)" }}>
          {error}
        </div>
      )}
      {confirmOpen && (
        <Modal title="发布本班改动" onClose={() => setConfirmOpen(false)} width={440}>
          <div className="sm" style={{ lineHeight: 1.8 }}>
            把这 {total} 处改动发布给「{target.name}」的学生？发布后学生下次打开就能看到。
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
            <button type="button" className="btn btn-primary" onClick={doPublish}>
              发布
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setConfirmOpen(false)}>
              取消
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

const TEACHER_TILES = [
  { to: "/teacher/class",   icon: "🏫", a: "#5B9BEF", b: "#3B6FD4", title: "我的班级",     desc: "班级码、名单人数、同步名单、重设口令" },
  { to: "/teacher/review",  icon: "📊", a: "#9B7BD4", b: "#7155B8", title: "讲评清单",     desc: "错得最多的题、错因分布、AI 讲这题" },
  { to: "/teacher/roster",  icon: "👥", a: "#4FB3C4", b: "#2C8B9E", title: "学生名单",     desc: "导入 Excel/CSV、核对名单、看谁没交" },
  { to: "/teacher/reports", icon: "💬", a: "#F0A24E", b: "#D07F27", title: "学生问题反馈", desc: "学生说哪道题有问题、标记已处理、直接去改题" },
  { to: "/teacher/publish", icon: "☁️", a: "#5BC08A", b: "#2F9A63", title: "发布到云端",   desc: "发布本班全部改动、撤回已删题，也管理最近 30 天导入的题" },
  { to: "/admin/import",    icon: "⬆️", a: "#E86A8A", b: "#C13F62", title: "导入题目",     desc: "拖 CSV/Excel/PDF 进来，预览、审核后入库" },
];

function TeacherPublishBlock({ current, classes = [], cloudCode, cloudSecret, user, toast, onDeleted }) {
  const [target, setTarget] = useState("");
  const [rows, setRows] = useState(null);
  const [picked, setPicked] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [tick, setTick] = useState(0);
  const [preview, setPreview] = useState(null);

  const options = classes.length ? classes : (current ? [current] : []);
  const effective = target || current?.code || options[0]?.code || "";
  const currentClass = options.find((cls) => cls.code === effective) || current || null;
  const settings = teacherQbankCloudSettings(currentClass, cloudCode, cloudSecret);

  useEffect(() => {
    if (!user?.token) return undefined;
    let alive = true;
    setError("");
    api
      .recentImports({ days: 30, classCode: effective })
      .then((res) => {
        if (!alive) return;
        setRows(res.items || []);
        setPicked({});
      })
      .catch((err) => {
        if (!alive) return;
        setRows([]);
        setError(err.message || "最近导入的题读取失败");
      });
    return () => { alive = false; };
  }, [effective, user?.token, tick]);

  const list = rows || [];
  const pickedIds = Object.keys(picked).filter((key) => picked[key]);
  const allPicked = list.length > 0 && pickedIds.length === list.length;

  const toggleOne = (qid) => setPicked((prev) => ({ ...prev, [qid]: !prev[qid] }));
  const toggleAll = () => {
    if (allPicked) { setPicked({}); return; }
    const next = {};
    list.forEach((row) => { next[row.qid] = true; });
    setPicked(next);
  };

  const doPublish = async () => {
    if (!pickedIds.length) { toast("先勾上要发布的题"); return; }
    setBusy("publish");
    try {
      const res = await api.publishSelected({
        cloud_base: settings.base,
        class_code: settings.classCode,
        secret: settings.secret,
        qids: pickedIds,
      });
      toast(res.published ? `已发布 ${Number(res.published)} 道到本班` : "这些题已经是最新的");
      setTick((n) => n + 1);
    } catch (err) {
      toast(err.message || "发布没成功");
    } finally {
      setBusy("");
    }
  };

  const doDelete = async () => {
    if (!pickedIds.length) { toast("先勾上要删除的题"); return; }
    setBusy("delete");
    const auth = api.editorHeaders(getAdminToken(), user?.token);
    let done = 0;
    try {
      for (const qid of pickedIds) {
        await api.softDeleteQuestion(qid, auth);
        done += 1;
      }
      toast(`已删除 ${done} 道，在运营页的删除列表里能恢复。这 ${done} 道如果发过给学生，要去上面的「发布本班改动」推一次下架`);
      setPicked({});
      setTick((n) => n + 1);
      onDeleted?.(done);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      toast(done ? `删除了 ${done} 道，后面那道没删成：${err.message}` : err.message || "删除没成功");
      setTick((n) => n + 1);
      if (done > 0) {
        onDeleted?.(done);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } finally {
      setBusy("");
    }
  };

  if (!user?.token) {
    return <div className="dim xs" style={{ marginTop: 12 }}>先登录老师账号。</div>;
  }

  return (
    <div style={{ marginTop: 12 }}>
      <h2 className="h3">最近 30 天导入</h2>
      <div className="sm" style={{ marginTop: 6, color: "var(--ink-2)", lineHeight: 1.6 }}>
        这里只列最近 30 天导入的题。已经删掉的题不会出现在这个列表里，要撤下架请用上面的「发布本班改动」。
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
        {options.length > 1 && (
          <select
            className="input"
            style={{ maxWidth: 220 }}
            value={effective}
            onChange={(ev) => setTarget(ev.target.value)}
          >
            {options.map((cls) => (
              <option key={cls.code} value={cls.code}>{cls.name || cls.code}</option>
            ))}
          </select>
        )}
        <button type="button" className="btn btn-quiet" onClick={() => setTick((n) => n + 1)}>
          刷新
        </button>
        <span className="dim xs">
          最近 30 天导入的题 {list.length} 道
          {list.length > 0 && `（已发布 ${list.filter((r) => r.published).length} 道）`}
        </span>
      </div>

      {error && <div className="callout warn" style={{ marginTop: 10 }}>{error}</div>}

      {rows && list.length === 0 && !error && (
        <div className="dim xs" style={{ marginTop: 12 }}>
          最近 30 天没导入新题。导入之后这里会一条条列出来，不用再翻题库找。
        </div>
      )}

      {list.length > 0 && (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12 }}>
            <label className="xs" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={allPicked} onChange={toggleAll} />
              全选（已勾 {pickedIds.length} 道）
            </label>
          </div>

          <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
            {list.map((row) => (
              <div
                key={row.qid}
                style={{
                  display: "flex", gap: 10, alignItems: "flex-start",
                  padding: "8px 10px", border: "1px solid var(--line)",
                  borderRadius: 8,
                  background: picked[row.qid] ? "var(--tint)" : "transparent",
                }}
              >
                <input
                  type="checkbox"
                  checked={Boolean(picked[row.qid])}
                  onChange={() => toggleOne(row.qid)}
                  style={{ marginTop: 3 }}
                  aria-label={`选择 ${row.qid}`}
                />
                <span style={{ flex: 1, minWidth: 0, cursor: "pointer" }} onClick={() => setPreview(row)}>
                  <span className="xs dim">
                    {row.qid} · {row.kp_main || "未标知识点"} · 加入 {row.created_at || ""}
                  </span>
                  <div style={{ marginTop: 2 }}>
                    {String(row.stem || "").length > 90 ? `${String(row.stem).slice(0, 90)}…` : String(row.stem || "")}
                  </div>
                </span>
                <button
                  type="button"
                  className="btn btn-quiet"
                  style={{ padding: "4px 10px", fontSize: 12, whiteSpace: "nowrap" }}
                  onClick={() => setPreview(row)}
                >
                  看题
                </button>
                <span className="chip-static" style={{ whiteSpace: "nowrap" }}>
                  {row.published ? "已发布" : "还没发布"}
                </span>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={doPublish} disabled={Boolean(busy)}>
              {busy === "publish" ? "发布中…" : `发布到云端（${pickedIds.length}）`}
            </button>
            <button type="button" className="btn btn-bad" onClick={doDelete} disabled={Boolean(busy)}>
              {busy === "delete" ? "删除中…" : `删除（${pickedIds.length}）`}
            </button>
          </div>
          <div className="dim xs" style={{ marginTop: 6 }}>
            删掉的题进运营页的删除列表，随时能恢复；也不会再发布给学生。
          </div>
        </>
      )}

      {preview && (
        <QuestionPreviewModal
          question={preview}
          userToken={user?.token}
          extraMeta={preview.published ? <span>已发布给本班</span> : null}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}

function TeacherReportsBlock({ current, cloudCode, cloudSecret, user, toast }) {
  const [reports, setReports] = useState([]);
  const [pending, setPending] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [markingId, setMarkingId] = useState(null);
  const [reportEditing, setReportEditing] = useState(null);
  const [previewQid, setPreviewQid] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!current || !user) return undefined;
    let alive = true;
    setLoading(true);
    setError("");
    const settings = teacherQbankCloudSettings(current, cloudCode, cloudSecret);
    if (!settings.base || !settings.classCode || !settings.secret) {
      setReports([]);
      setPending(0);
      setError("先开通云端再查看学生反馈");
      setLoading(false);
      return () => { alive = false; };
    }
    api.cloudTeacherReports(settings.base, settings.classCode, settings.secret)
      .then((result) => {
        if (!alive) return;
        setReports((Array.isArray(result?.items) ? result.items : [])
          .filter((item) => !Number(item?.handled))
          .slice(0, 50));
        setPending(Number(result?.pending) || 0);
      })
      .catch((requestError) => {
        if (!alive) return;
        setReports([]);
        setPending(0);
        setError(requestError.message || "学生反馈读取失败");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [current?.code, current?.cloud_code, cloudCode, cloudSecret, user?.user_id, tick]);

  const markHandled = async (item, silent = false) => {
    if (!current || !item || markingId !== null) return false;
    const settings = teacherQbankCloudSettings(current, cloudCode, cloudSecret);
    if (!settings.base || !settings.classCode || !settings.secret) {
      setError("先开通云端再处理学生反馈");
      return false;
    }
    setMarkingId(item.id);
    setError("");
    try {
      const result = await api.cloudTeacherReportsHandled(
        settings.base,
        settings.classCode,
        settings.secret,
        [Number(item.id)],
      );
      setReports((rows) => rows.filter((row) => row.id !== item.id));
      setPending((value) => Math.max(0, value - Math.max(1, Number(result?.updated) || 0)));
      if (!silent) toast("已标记处理");
      return true;
    } catch (requestError) {
      setError(requestError.message || "标记失败，稍后再试");
      return false;
    } finally {
      setMarkingId(null);
    }
  };

  const saveAndHandle = async (item) => {
    const handled = await markHandled(item, true);
    if (!handled) throw new Error("题目已保存，但反馈还没标记处理");
    setReportEditing(null);
    toast("已保存并标记处理");
  };

  return (
    <section aria-labelledby="teacher-reports-title">
      <div className="side-title" id="teacher-reports-title" style={{ marginTop: 0 }}>
        学生问题反馈
      </div>
      <div className="sm dim" style={{ marginTop: 6 }}>
        学生点名说哪道题有问题，看过后点「已处理」，或直接「去改题」。
      </div>
      {loading && <div className="loading" style={{ marginTop: 8 }}>正在读取学生反馈…</div>}
      {!loading && !error && pending === 0 && (
        <div className="dim sm" style={{ marginTop: 8 }}>暂时没有学生反馈</div>
      )}
      {!loading && pending > 0 && (
        <div className="sm" style={{ marginTop: 8 }}>待处理 {pending} 条</div>
      )}
      {error && (
        <div className="notice" role="alert" style={{ marginTop: 12, borderLeftColor: "var(--bad)" }}>
          {error}
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginLeft: 10 }}
            onClick={() => setTick((value) => value + 1)}
          >
            重试
          </button>
        </div>
      )}
      {!loading && reports.length > 0 && (
        <div style={{ marginTop: 12 }}>
          {reports.map((item) => (
            <div
              key={item.id}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 12,
                padding: "10px 0",
                borderBottom: "1px solid var(--line)",
                flexWrap: "wrap",
              }}
            >
              <div style={{ flex: "1 1 320px", minWidth: 0 }}>
                <div className="sm">
                  题号 {item.qid} · {item.student_no || "未填学号"} + {item.real_name || "未填姓名"}
                </div>
                <div className="xs dim" style={{ marginTop: 4 }}>
                  {cloudSyncTime(item.created_at)} · {QBANK_REPORT_LABELS[item.kind] || item.kind || "其它"}
                </div>
                <div className="sm" style={{ marginTop: 6, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {item.note || "没写补充"}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={() => setPreviewQid(item.qid)}
                >
                  看题
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => markHandled(item)}
                  disabled={markingId !== null}
                >
                  {markingId === item.id ? "处理中…" : "已处理"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={() => setReportEditing(item)}
                  disabled={markingId !== null}
                >
                  去改题
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {previewQid && (
        <QuestionPreviewModal
          qid={previewQid}
          userToken={user?.token}
          onClose={() => setPreviewQid("")}
        />
      )}
      {reportEditing && (
        <Editor
          id={reportEditing.qid}
          userToken={user.token}
          onClose={() => setReportEditing(null)}
          onSave={() => saveAndHandle(reportEditing)}
          onSaved={() => setTick((value) => value + 1)}
        />
      )}
    </section>
  );
}

function LegacyStudentRoster({ classes, cur, user, onClassChange, handleAuthError, toast }) {
  const fileRef = useRef(null);
  const [roster, setRoster] = useState(null);
  const [loadErr, setLoadErr] = useState("");
  const [actionErr, setActionErr] = useState("");
  const [retryAction, setRetryAction] = useState(null);
  const [preview, setPreview] = useState(null);
  const [lastFile, setLastFile] = useState(null);
  const [search, setSearch] = useState("");
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState("");
  const [dragging, setDragging] = useState(false);
  const [loadTick, setLoadTick] = useState(0);

  useEffect(() => {
    setPreview(null);
    setLastFile(null);
    setActionErr("");
    setRetryAction(null);
    setSearch("");
  }, [cur]);

  useEffect(() => {
    if (!cur || !user) return undefined;
    let alive = true;
    setRoster(null);
    setLoadErr("");
    api.teacherRoster(cur, user.token).then((rows) => {
      if (alive) setRoster(rows);
    }).catch((e) => {
      if (!alive) return;
      if (!handleAuthError(e)) setLoadErr(e.message || "名单读取失败");
    });
    return () => { alive = false; };
  }, [cur, user, loadTick]);

  const showActionError = (e, retry) => {
    if (handleAuthError(e)) return;
    setActionErr(e.message || "请求失败，请重试");
    setRetryAction(() => retry);
  };

  const doParse = async (file) => {
    if (!file || !cur) return;
    setLastFile(file);
    setParsing(true);
    setActionErr("");
    setRetryAction(null);
    try {
      const result = await api.teacherRosterParse(file, cur, user.token);
      setPreview(result);
    } catch (e) {
      setPreview(null);
      showActionError(e, () => doParse(file));
    } finally {
      setParsing(false);
    }
  };

  const doImport = async () => {
    if (!preview?.token_from_parse || !cur) return;
    setImporting(true);
    setActionErr("");
    setRetryAction(null);
    try {
      const result = await api.teacherRosterImport(cur, preview.token_from_parse, user.token);
      toast(`新增 ${result.added}、更新 ${result.updated}、跳过 ${result.skipped}`);
      setPreview(null);
      setLastFile(null);
      setLoadTick((n) => n + 1);
    } catch (e) {
      showActionError(e, doImport);
    } finally {
      setImporting(false);
    }
  };

  const doDelete = async (studentNo) => {
    if (!window.confirm(`从名单中删除学号 ${studentNo}？`)) return;
    setDeleting(studentNo);
    setActionErr("");
    setRetryAction(null);
    try {
      await api.teacherRosterDelete(studentNo, cur, user.token);
      toast("已从名单删除");
      setLoadTick((n) => n + 1);
    } catch (e) {
      showActionError(e, () => doDeleteAgain(studentNo));
    } finally {
      setDeleting("");
    }
  };

  const doDeleteAgain = async (studentNo) => {
    setDeleting(studentNo);
    setActionErr("");
    setRetryAction(null);
    try {
      await api.teacherRosterDelete(studentNo, cur, user.token);
      toast("已从名单删除");
      setLoadTick((n) => n + 1);
    } catch (e) {
      showActionError(e, () => doDeleteAgain(studentNo));
    } finally {
      setDeleting("");
    }
  };

  const summary = preview?.summary;
  const duplicateCount = summary ? summary.dup_in_file + summary.dup_in_db : 0;
  const importableCount = summary ? summary.ok + summary.dup_in_db : 0;
  const needle = search.trim().toLowerCase();
  const filtered = (roster || []).filter((row) => (
    !needle
    || row.student_no.toLowerCase().includes(needle)
    || row.real_name.toLowerCase().includes(needle)
  ));

  return (
    <section className="roster-section" aria-labelledby="roster-title">
      <div className="rule" style={{ margin: "0 0 24px" }} />
      <div className="roster-heading">
        <div>
          <div className="side-title" id="roster-title" style={{ margin: 0 }}>学生名单</div>
          <div className="dim xs" style={{ marginTop: 4 }}>拖入 Excel 或 CSV，先预览，再确认入库。</div>
        </div>
        <div className="roster-toolbar">
          <select
            className="select roster-class-select"
            value={cur || ""}
            onChange={(e) => onClassChange(e.target.value)}
            disabled={(classes || []).length === 0}
            aria-label="名单班级"
          >
            {(classes || []).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
          <span className="sm num">共 {roster === null ? "—" : roster.length} 人</span>
          <button type="button" className="btn btn-sm btn-quiet"
            onClick={() => setLoadTick((n) => n + 1)} disabled={!cur}>
            刷新
          </button>
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".csv,.xlsx,.xlsm,.txt"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) doParse(file);
        }}
      />
      <div
        className={`roster-drop ${dragging ? "is-over" : ""}`}
        role="button"
        tabIndex={0}
        onClick={() => !parsing && cur && fileRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !parsing && cur) {
            e.preventDefault();
            fileRef.current?.click();
          }
        }}
        onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) doParse(file);
        }}
      >
        <strong>{parsing ? "正在识别…" : "把学生名单拖到这里"}</strong>
        <span className="sm dim">或点选文件 · 支持 .csv / .xlsx / .xlsm / .txt</span>
        {lastFile && <span className="xs dim">{lastFile.name}</span>}
      </div>

      {loadErr && (
        <div className="notice roster-error" role="alert">
          {loadErr}
          <button type="button" className="btn btn-sm" onClick={() => setLoadTick((n) => n + 1)}>重试</button>
        </div>
      )}
      {actionErr && (
        <div className="notice roster-error" role="alert">
          {actionErr}
          {retryAction && <button type="button" className="btn btn-sm" onClick={retryAction}>重试</button>}
        </div>
      )}

      {preview && summary && (
        <div className="roster-preview">
          <div className="roster-preview-head">
            <div>
              <div className="sm">
                识别 {summary.total} 行：可导入 {summary.ok}、重复 {duplicateCount}、格式错 {summary.invalid}
              </div>
              <div className="xs dim" style={{ marginTop: 2 }}>
                与库内重复的行确认后会更新姓名；文件内重复和无效行会跳过。
              </div>
            </div>
            <button type="button" className="btn btn-primary"
              onClick={doImport} disabled={importing || importableCount === 0}>
              {importing ? "正在导入…" : `确认导入 ${importableCount} 人`}
            </button>
          </div>
          <div className="roster-table-wrap">
            <table className="roster-table">
              <thead>
                <tr><th>行号</th><th>学号</th><th>姓名</th><th>状态</th></tr>
              </thead>
              <tbody>
                {preview.rows.map((row, index) => {
                  const status = rosterStatus(row);
                  return (
                    <tr key={`${row.line}-${row.student_no}-${index}`}>
                      <td className="num">{row.line}</td>
                      <td className="num">{row.student_no || "—"}</td>
                      <td>{row.real_name || "—"}</td>
                      <td>
                        <span className={`roster-status ${status.className}`}>{status.label}</span>
                        {row.reason && row.reason !== status.label
                          && <span className="roster-reason">{row.reason}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="roster-list-head">
        <input
          className="input roster-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="按学号或姓名搜索"
          aria-label="搜索学生名单"
        />
        <span className="xs dim">{needle ? `显示 ${filtered.length} 人` : "名单入库后可用于后续作答校验"}</span>
      </div>

      {roster === null && !loadErr && <div className="loading" style={{ padding: "24px 0" }}>正在读取名单…</div>}
      {roster !== null && roster.length === 0 && (
        <div className="roster-empty">还没有名单，把 Excel 拖进来就行</div>
      )}
      {roster !== null && roster.length > 0 && filtered.length === 0 && (
        <div className="roster-empty">没有匹配的学号或姓名</div>
      )}
      {filtered.length > 0 && (
        <div className="roster-table-wrap">
          <table className="roster-table roster-list-table">
            <thead>
              <tr><th>学号</th><th>姓名</th><th>加入时间</th><th>操作</th></tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.student_no}>
                  <td className="num">{row.student_no}</td>
                  <td>{row.real_name}</td>
                  <td className="num dim">{row.created_at}</td>
                  <td>
                    <button type="button" className="btn btn-sm btn-quiet roster-delete"
                      onClick={() => doDelete(row.student_no)} disabled={deleting === row.student_no}>
                      {deleting === row.student_no ? "删除中…" : "删除"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LegacyTeacher() {
  const { user: rawUser, authExpired, toast } = useApp();
  // 忘了登录、但开了管理员模式：用一个虚拟教师身份把页面撑起来，
  // 真实权限由后端按口令判定。否则页面里几十处 user.xxx 会取到 null。
  const adminOn = Boolean(getAdminToken());
  const user = rawUser || (adminOn ? { user_id: 0, token: "", role: "teacher", nickname: "管理员" } : null);
  const nav = useNavigate();
  const [classes, setClasses] = useState(null);
  const [classesFor, setClassesFor] = useState(null);
  const [name, setName] = useState("");
  const [cur, setCur] = useState(null);
  const [overview, setOverview] = useState(null);
  const [overviewFor, setOverviewFor] = useState(null);
  const [overviewTick, setOverviewTick] = useState(0);
  const [editing, setEditing] = useState(null);
  const [err, setErr] = useState("");
  const [expired, setExpired] = useState(false);
  const [loadTick, setLoadTick] = useState(0);
  const [deletingClass, setDeletingClass] = useState("");
  const [cloudCredsOpen, setCloudCredsOpen] = useState(false);
  const [cloudCredForm, setCloudCredForm] = useState({ base: "", classCode: "", adminSecret: "" });
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const [cloudConflict, setCloudConflict] = useState(false);
  const [cloudLast, setCloudLast] = useState(getCloudSyncLast());

  const handleAuthError = (e) => {
    if (!api.isAuthExpired(e)) return false;
    setExpired(true);
    nav("/login", { replace: true, state: { authExpired: true } });
    return true;
  };

  const load = () => {
    setClasses(null);
    setClassesFor(null);
    setCur(null);
    setOverview(null);
    setOverviewFor(null);
    if (!user) return;
    const uid = user.user_id;
    setErr("");
    api.teacherClasses(user.token).then((r) => {
      setClassesFor(uid);
      setClasses(r);
      setCur((current) => (
        r.some((c) => c.code === current) ? current : (r[0]?.code || null)
      ));
    }).catch((e) => {
      setClassesFor(uid);
      setClasses([]);
      if (!handleAuthError(e)) setErr(e.message);
    });
  };

  const editCloudBoardCreds = () => {
    const saved = getCloudBoardCreds();
    setCloudError("");
    setCloudConflict(false);
    setCloudBusy(false);
    setCloudLast(getCloudSyncLast());
    setCloudCredForm({
      base: saved.base || getSyncSettings()?.address || api.DEFAULT_SYNC_ADDRESS,
      classCode: cur || saved.classCode || "",
      adminSecret: saved.adminSecret || "",
    });
    setCloudCredsOpen(true);
  };

  const openCloudBoard = () => {
    const creds = getCloudBoardCreds();
    const base = resolveCloudBoardBase(
      creds.base,
      getSyncSettings()?.address,
      api.DEFAULT_SYNC_ADDRESS,
    );
    if (!base) {
      toast("云端网址为空，请手动填写后再试");
      return;
    }
    const classCode = String(creds.classCode || "").trim();
    const adminSecret = String(creds.adminSecret || "").trim();
    if (!classCode || !adminSecret) {
      setCloudError("");
      setCloudConflict(false);
      setCloudCredForm({
        base: creds.base || getSyncSettings()?.address || api.DEFAULT_SYNC_ADDRESS,
        classCode,
        adminSecret,
      });
      setCloudCredsOpen(true);
      return;
    }
    const opened = window.open(
      api.buildCloudBoardUrl(base, classCode, adminSecret, user.user_id),
      "_blank",
    );
    if (opened) {
      try { opened.opener = null; } catch (e) { /* 忽略跨窗口限制 */ }
    } else {
      toast("浏览器拦了新窗口，请允许弹窗后重试");
    }
  };

  const submitCloudSync = async ({
    base, classCode, adminSecret, localClassCode = classCode,
  }) => {
    if (cloudBusy) return;
    setCloudBusy(true);
    setCloudError("");
    setCloudConflict(false);
    try {
      const result = await api.teacherCloudSync({
        class_code: classCode,
        admin_secret: adminSecret,
        base,
        local_class_code: localClassCode,
      }, user.token);
      const cloudCode = result.cloud_code || classCode;
      setCloudBoardCreds({ base, classCode: cloudCode, adminSecret });
      const last = {
        at: new Date().toISOString(),
        students: result.students,
        classCode: cloudCode,
      };
      setCloudSyncLast(last);
      setCloudLast(last);
      setCloudCredForm({ base, classCode: cloudCode, adminSecret });
      setCloudCredsOpen(false);
      toast(`云端已同步 · ${result.students} 人`);
      const opened = window.open(
        api.buildCloudBoardUrl(base, cloudCode, adminSecret, user.user_id),
        "_blank",
      );
      if (opened) {
        try { opened.opener = null; } catch (e) { /* 忽略跨窗口限制 */ }
      } else {
        toast("浏览器拦了新窗口，请允许弹窗后重试");
      }
    } catch (e) {
      if (!handleAuthError(e)) {
        setCloudConflict(e.status === 409);
        setCloudError(e.message);
      }
    } finally {
      setCloudBusy(false);
    }
  };

  const syncCloudBoardCreds = async (event) => {
    event.preventDefault();
    if (cloudBusy) return;
    const base = resolveCloudBoardBase(
      cloudCredForm.base,
      getSyncSettings()?.address,
      api.DEFAULT_SYNC_ADDRESS,
    );
    if (!base) {
      setCloudError("云端网址为空，请手动填写后再试");
      setCloudConflict(false);
      return;
    }
    const classCode = cloudCredForm.classCode.trim();
    const adminSecret = cloudCredForm.adminSecret.trim();
    if (!classCode || !adminSecret) {
      setCloudError("请填写云端班级码和管理口令");
      setCloudConflict(false);
      return;
    }
    await submitCloudSync({
      base,
      classCode,
      adminSecret,
      localClassCode: cur || classCode,
    });
  };

  const retryWithSuffixedClassCode = async () => {
    if (cloudBusy) return;
    const base = resolveCloudBoardBase(
      cloudCredForm.base,
      getSyncSettings()?.address,
      api.DEFAULT_SYNC_ADDRESS,
    );
    const localClassCode = (cur || cloudCredForm.classCode).trim();
    const adminSecret = cloudCredForm.adminSecret.trim();
    const classCode = withRandomCloudSuffix(cloudCredForm.classCode);
    if (!base || !classCode || !adminSecret) {
      setCloudError("请补齐云端网址、班级码和管理口令");
      return;
    }
    setCloudCredForm({ ...cloudCredForm, classCode });
    setCloudConflict(false);
    await submitCloudSync({
      base, classCode, adminSecret, localClassCode,
    });
  };

  const openExistingCloudBoard = () => {
    const base = resolveCloudBoardBase(
      cloudCredForm.base,
      getCloudBoardCreds().base,
      getSyncSettings()?.address,
      api.DEFAULT_SYNC_ADDRESS,
    );
    const classCode = cloudCredForm.classCode.trim();
    const adminSecret = cloudCredForm.adminSecret.trim();
    if (!base || !classCode || !adminSecret) {
      openCloudBoard();
      return;
    }
    setCloudBoardCreds({ base, classCode, adminSecret });
    setCloudCredsOpen(false);
    const opened = window.open(
      api.buildCloudBoardUrl(base, classCode, adminSecret, user.user_id),
      "_blank",
    );
    if (opened) {
      try { opened.opener = null; } catch (e) { /* 忽略跨窗口限制 */ }
    } else {
      toast("浏览器拦了新窗口，请允许弹窗后重试");
    }
  };

  const removeClass = async (target) => {
    if (!target || deletingClass) return;
    setDeletingClass(target.code);
    setErr("");
    try {
      const impact = await api.teacherClassImpact(target.code, user.token);
      const count = (value) => Number(value || 0).toLocaleString("zh-CN");
      const confirmed = window.confirm(
        `删除「${impact.name}」？该班现有 名单 ${count(impact.roster)} 人、`
        + `在册学生 ${count(impact.students)} 人、作答 ${count(impact.attempts)} 条。\n`
        + "删除后班级码失效、名单清空，学生账号与作答记录会保留"
        + "（只是退出班级）。此操作不可撤销。",
      );
      if (!confirmed) return;

      const result = await api.deleteTeacherClass(target.code, user.token);
      toast(`已删除班级，名单 ${result.deleted_roster} 人已清空`);

      const uid = user.user_id;
      const remaining = (classes || []).filter((item) => item.code !== target.code);
      const nextCur = remaining.some((item) => item.code === cur)
        ? cur
        : (remaining[0]?.code || null);
      setClassesFor(uid);
      setClasses(remaining);
      setCur(nextCur);
      if (nextCur) {
        setOverviewTick((n) => n + 1);
      } else {
        setOverview(null);
        setOverviewFor(null);
      }

      try {
        const latest = await api.teacherClasses(user.token);
        const latestCur = latest.some((item) => item.code === nextCur)
          ? nextCur
          : (latest[0]?.code || null);
        setClasses(latest);
        setCur(latestCur);
        if (!latestCur) {
          setOverview(null);
          setOverviewFor(null);
        }
      } catch (e) {
        if (!handleAuthError(e)) setErr(e.message);
      }
    } catch (e) {
      if (!handleAuthError(e)) toast(e.message);
    } finally {
      setDeletingClass("");
    }
  };

  useEffect(load, [user, loadTick]);

  useEffect(() => {
    if (!cur || !user) {
      setOverview(null);
      setOverviewFor(null);
      return undefined;
    }
    const uid = user.user_id;
    const code = cur;
    let alive = true;
    api.teacherOverview(code, user.token).then((r) => {
      if (!alive) return;
      setOverview(r);
      setOverviewFor({ uid, code });
    }).catch((e) => {
      if (!alive) return;
      setOverview(null);
      setOverviewFor({ uid, code });
      if (!handleAuthError(e)) setErr(e.message);
    });
    return () => { alive = false; };
  }, [cur, user, overviewTick]);

  if (authExpired || expired) {
    return <AuthExpiredNotice detail="教师登录态已经过期，请重新登录后查看班级。" />;
  }
  if (!user || (user.role !== "teacher" && !getAdminToken())) {
    return (
      <div className="container-narrow" style={{ textAlign: "center" }}>
        <div className="label">教师</div>
        <h1 className="h1" style={{ marginTop: 8, fontSize: 26 }}>教师账号由管理员创建</h1>
        <p className="lead" style={{ marginTop: 10 }}>
          教师不开放自助注册，避免谁都能看到全班数据。拿到昵称和密码后，用普通登录入口登进来，这里就会出现你的班级。
        </p>
        <Link to="/login" className="btn btn-primary btn-lg" style={{ marginTop: 20 }}>去登录</Link>
      </div>
    );
  }
  if (classesFor !== user.user_id) {
    return <div className="container"><div className="loading">正在读取班级数据…</div></div>;
  }

  return (
    <div className="container teacher-page">
      <div className="label">教师</div>
      <h1 className="h1" style={{ marginTop: 6 }}>我的班级</h1>
      <p className="lead" style={{ marginTop: 8 }}>建一个班就得到一个班级码，发给学生，他们注册时填上就归到这个班。</p>
      <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm" onClick={openCloudBoard}>
          班级看板（手机也能看）↗
        </button>
        <button type="button" className="btn btn-sm btn-quiet" onClick={editCloudBoardCreds}>
          设置班级
        </button>
      </div>

      <div className="rule" style={{ margin: "28px 0" }} />

      <div className="teacher-grid">
        <div>
          <div className="side-title">班级</div>
          {(classes || []).map((c) => (
            <div key={c.code} style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button type="button"
                className={`tree-chapter ${cur === c.code ? "on" : ""}`}
                style={{ flex: 1, minWidth: 0 }}
                onClick={() => setCur(c.code)}>
                <span>{c.name}</span>
                <span className="tree-count">{rosterCountLabel(c)}</span>
              </button>
              <button type="button" className="btn btn-sm btn-quiet"
                aria-label={`删除班级 ${c.name}`}
                style={{ flex: "none", height: 30, minHeight: 30, padding: "0 8px" }}
                disabled={deletingClass === c.code}
                onClick={() => removeClass(c)}>
                {deletingClass === c.code ? "删除中…" : "删除"}
              </button>
            </div>
          ))}
          {(classes || []).length === 0 && (
            <div className="dim sm">还没有班级，先在下面建一个</div>
          )}

          <div style={{ display: "flex", gap: 6, marginTop: 16 }}>
            <input className="input" placeholder="新建班级名" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="button" className="btn" onClick={async () => {
              if (!name.trim()) return;
              try {
                const r = await api.createClass(name.trim(), user.token);
                setName(""); load();
                toast(`班级码：${r.code}`);
              } catch (e) {
                if (!handleAuthError(e)) toast(e.message);
              }
            }}>建班</button>
          </div>
        </div>

        <div style={{ minWidth: 0 }}>
          {err && (
            <div className="notice" style={{ borderLeftColor: "var(--bad)" }}>
              {err}
              <button type="button" className="btn btn-sm" style={{ marginLeft: 10 }}
                onClick={() => setLoadTick((n) => n + 1)}>
                重试
              </button>
            </div>
          )}
          {cur && overview && overviewFor?.uid === user.user_id && overviewFor?.code === cur ? (
            <>
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                <div className="side-title" style={{ margin: 0 }}>班级码</div>
                <span className="serif" style={{ fontSize: 20, letterSpacing: ".08em" }}>{cur}</span>
                <button type="button" className="btn btn-sm btn-quiet"
                  onClick={() => { navigator.clipboard && navigator.clipboard.writeText(cur); toast("已复制"); }}>
                  复制
                </button>
                <span className="dim xs">把码发给学生，注册时填上就归到这个班</span>
              </div>

            </>
          ) : !cur ? (
            <div className="dim sm">还没有班级，先在下面建一个。</div>
          ) : (
            <div className="dim sm">
              {overviewFor?.uid === user.user_id && overviewFor?.code === cur
                ? "班级数据读取失败，请重试。"
                : "正在读取班级数据…"}
            </div>
          )}
        </div>
      </div>

      <StudentRoster
        classes={classes}
        cur={cur}
        user={user}
        onClassChange={setCur}
        handleAuthError={handleAuthError}
        toast={toast}
      />

      {cloudCredsOpen && (
        <Modal title="同步名单" onClose={() => setCloudCredsOpen(false)} width={480}>
          <form onSubmit={syncCloudBoardCreds}>
            <p className="sm dim" style={{ marginTop: 0, marginBottom: 18, lineHeight: 1.8 }}>
              填好班级码和管理口令，点一次就会在云端开班并把本地名单同步过去；已有班级会自动接上。
            </p>
            <div className="field">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <label htmlFor="cloud-board-base">云端网址（一般不用改）</label>
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={() => setCloudCredForm({ ...cloudCredForm, base: api.DEFAULT_SYNC_ADDRESS })}
                >
                  恢复默认
                </button>
              </div>
              <input
                id="cloud-board-base"
                className="input"
                value={cloudCredForm.base}
                onChange={(e) => setCloudCredForm({ ...cloudCredForm, base: e.target.value })}
                autoComplete="off"
              />
              <p className="sm dim" style={{ margin: "6px 0 0" }}>
                默认 https://gaoshu-cloud.onrender.com ，除非老师另有部署
              </p>
            </div>
            <div className="field">
              <label htmlFor="cloud-board-class-code">班级码</label>
              <input
                id="cloud-board-class-code"
                className="input"
                value={cloudCredForm.classCode}
                onChange={(e) => setCloudCredForm({ ...cloudCredForm, classCode: e.target.value })}
                autoComplete="off"
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="cloud-board-admin-secret">口令</label>
              <input
                id="cloud-board-admin-secret"
                className="input"
                type="password"
                value={cloudCredForm.adminSecret}
                onChange={(e) => setCloudCredForm({ ...cloudCredForm, adminSecret: e.target.value })}
                autoComplete="off"
              />
            </div>
            {cloudError && (
              <div className="xs" role="alert" style={{ color: "var(--bad)", marginBottom: 12 }}>
                {cloudError}
              </div>
            )}
            {cloudConflict && (
              <div style={{
                display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
                marginBottom: 12, padding: "10px 12px", borderRadius: 8,
                background: "rgba(255, 255, 255, 0.04)",
              }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={retryWithSuffixedClassCode}
                  disabled={cloudBusy}
                >
                  换个班级码自动开通
                </button>
                <span className="xs dim">或改用当初设的管理口令</span>
              </div>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-quiet" onClick={() => setCloudCredsOpen(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={cloudBusy}>
                {cloudBusy ? "正在同步名单…（首次可能要等 30–60 秒）" : "同步名单"}
              </button>
            </div>
            <div className="xs dim" style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              gap: 12, flexWrap: "wrap", marginTop: 12,
            }}>
              <span>
                {cloudLast?.at
                  ? `上次同步：${cloudSyncTime(cloudLast.at)} · ${cloudLast.students || 0} 人`
                  : ""}
              </span>
              <button type="button" className="roster-template-link" onClick={openExistingCloudBoard}>
                已有班级，直接打开
              </button>
            </div>
          </form>
        </Modal>
      )}

      {editing && <Editor id={editing} userToken={user.token} onClose={() => setEditing(null)} onSaved={() => {
        if (cur) api.teacherOverview(cur, user.token).then(setOverview).catch(() => {});
      }} />}
    </div>
  );
}

export default function Teacher({ section = "" } = {}) {
  const { user: rawUser, authExpired, toast } = useApp();
  // 忘了登录、但开了管理员模式：用一个虚拟教师身份把页面撑起来，
  // 真实权限由后端按口令判定。否则页面里几十处 user.xxx 会取到 null。
  const adminOn = Boolean(getAdminToken());
  const user = rawUser || (adminOn ? { user_id: 0, token: "", role: "teacher", nickname: "管理员" } : null);
  const nav = useNavigate();
  const [classes, setClasses] = useState(null);
  const [classesFor, setClassesFor] = useState(null);
  const [selected, setSelected] = useState("");
  const [lessonName, setLessonName] = useState("");
  const [cloudCode, setCloudCode] = useState("");
  const [cloudSecret, setCloudSecret] = useState("");
  const [cloudSecretVisible, setCloudSecretVisible] = useState(false);
  const [cloudCredsOpen, setCloudCredsOpen] = useState(false);
  const resetSecretLinkRef = useRef(null);
  const cloudBase = api.DEFAULT_SYNC_ADDRESS;
  const [moreOpen, setMoreOpen] = useState(true);
   // 默认展开：登录后立即挂载名单/讲评清单并自动拉数据，不必先点未看板
  const [resetOpen, setResetOpen] = useState(false);
  const [newSecret, setNewSecret] = useState("");
  const [confirmSecret, setConfirmSecret] = useState("");
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const [cloudLast, setCloudLast] = useState(getCloudSyncLast());
  const [deleteDialog, setDeleteDialog] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleteAction, setDeleteAction] = useState("");
  const [deleteClassCode, setDeleteClassCode] = useState("");
  const [deleteSecret, setDeleteSecret] = useState("");
  const [deleteProbe, setDeleteProbe] = useState(null);
  const [deleteConfirmCode, setDeleteConfirmCode] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [overview, setOverview] = useState(null);
  const [overviewFor, setOverviewFor] = useState(null);
  const [overviewTick, setOverviewTick] = useState(0);
  const [editing, setEditing] = useState(null);
  const [err, setErr] = useState("");
  const [qbankPublishRefresh, setQbankPublishRefresh] = useState(0);

  const current = (classes || []).find((item) => item.code === selected) || null;
  const cloudReady = Boolean(current?.cloud_secret && current?.cloud_code);
  const currentRef = useRef(current);
  const syncClassRef = useRef(null);
  const autoSyncTimer = useRef(null);
  const initialAutoSyncTimer = useRef(null);
  const autoSyncedFor = useRef(null);

  const scheduleAutoSync = useCallback(() => {
    if (autoSyncTimer.current) window.clearTimeout(autoSyncTimer.current);
    autoSyncTimer.current = window.setTimeout(() => {
      autoSyncTimer.current = null;
      if (currentRef.current?.cloud_code && currentRef.current?.cloud_secret) {
        syncClassRef.current?.({ silent: true });
      }
    }, 1500);
  }, []);

  useEffect(() => {
    document.body.classList.add("teacher-unified-page");
    return () => document.body.classList.remove("teacher-unified-page");
  }, []);

  // 一打开教师页就静默把云端叫醒（10 分钟内不重复），
  // 这样点「进入班级看板」时不用再等 30–60 秒冷启动。
  useEffect(() => {
    if (!user) return;
    const WARM_KEY = "gs_cloud_warm_at";
    const last = Number(window.localStorage.getItem(WARM_KEY) || 0);
    if (Date.now() - last < 10 * 60 * 1000) return;
    window.localStorage.setItem(WARM_KEY, String(Date.now()));
    api.cloudWarmup().catch(() => {});
  }, [user]);
  useEffect(() => {
    setCloudSecretVisible(false);
  }, [selected, cloudReady]);

  useEffect(() => {
    currentRef.current = current;
  }, [current]);

  useEffect(() => () => {
    if (autoSyncTimer.current) window.clearTimeout(autoSyncTimer.current);
    if (initialAutoSyncTimer.current) {
      window.clearTimeout(initialAutoSyncTimer.current);
      initialAutoSyncTimer.current = null;
    }
  }, []);

  const handleAuthError = (e) => {
    if (!api.isAuthExpired(e)) return false;
    nav("/login", { replace: true, state: { authExpired: true } });
    return true;
  };

  const applyClassToForm = (item) => {
    const saved = getCloudBoardCreds();
    const localCode = item?.code || "";
    const savedMatches = saved.classCode
      && [localCode, item?.cloud_code].filter(Boolean).includes(saved.classCode);
    setCloudCode(item?.cloud_code || localCode);
    setCloudSecret(item?.cloud_secret || (savedMatches ? saved.secret : ""));
  };

  const refreshClasses = async (preferredCode = selected) => {
    if (!user) return [];
    const rows = await api.teacherClasses(user.token);
    setClasses(rows);
    setClassesFor(user.user_id);
    const next = rows.find((item) => item.code === preferredCode) || rows[0] || null;
    setSelected(next?.code || "");
    if (next) applyClassToForm(next);
    return rows;
  };

  const loadClasses = () => {
    setClasses(null);
    setClassesFor(null);
    setErr("");
    if (!user) return;
    refreshClasses("").catch((e) => {
      setClasses([]);
      setClassesFor(user.user_id);
      if (!handleAuthError(e)) setErr(e.message || "班级读取失败");
    });
  };

  useEffect(loadClasses, [user]);

  useEffect(() => {
    if (!current || !user) {
      setOverview(null);
      setOverviewFor(null);
      return undefined;
    }
    let alive = true;
    api.teacherOverview(current.code, user.token).then((result) => {
      if (!alive) return;
      setOverview(result);
      setOverviewFor({ uid: user.user_id, code: current.code });
    }).catch((e) => {
      if (!alive) return;
      setOverview(null);
      setOverviewFor({ uid: user.user_id, code: current.code });
      if (!handleAuthError(e)) setErr(e.message || "班级数据读取失败");
    });
    return () => { alive = false; };
  }, [current?.code, user, overviewTick]);

  const switchClass = (code) => {
    const item = (classes || []).find((entry) => entry.code === code) || null;
    setSelected(code);
    setResetOpen(false);
    setCloudError("");
    if (item) applyClassToForm(item);
    scheduleAutoSync();
  };

  const openBoardWith = (base, classCode, secret) => {
    const address = resolveCloudBoardBase(
      base,
      getSyncSettings()?.address,
      api.DEFAULT_SYNC_ADDRESS,
    );
    if (!address || !classCode || !secret) {
      setCloudError("先填班级码和口令");
      return;
    }
    setCloudBoardCreds({ base: address, classCode, secret });
    const opened = window.open(
      api.buildCloudBoardUrl(address, classCode, secret, user.user_id),
      "_blank",
    );
    if (opened) {
      try { opened.opener = null; } catch (e) { /* 忽略跨窗口限制 */ }
    } else {
      toast("浏览器拦了新窗口，请允许弹窗后重试");
    }
  };

  const syncClass = async ({ silent = false, onRequest } = {}) => {
    if (!current || cloudBusy) {
      if (!current) {
        const message = "先在「更多」里建一个班级";
        setCloudError(silent
          ? `名单自动同步失败：${message}（可点「立即同步名单」重试）`
          : message);
      }
      return false;
    }
    const code = (cloudCode.trim() || current?.cloud_code || "").trim().toUpperCase();
    const secret = (cloudSecret.trim() || current?.cloud_secret || "").trim();
    if (secret.length < 4 || secret.length > 32) {
      const message = "口令要 4–32 位";
      setCloudError(silent
        ? `名单自动同步失败：${message}（可点「立即同步名单」重试）`
        : message);
      return false;
    }
    if (!code) {
      const message = "先填班级码";
      setCloudError(silent
        ? `名单自动同步失败：${message}（可点「立即同步名单」重试）`
        : message);
      return false;
    }
    setCloudBusy(true);
    setCloudError("");
    try {
      onRequest?.();
      const result = await api.teacherCloudSync({
        class_code: code,
        secret,
        base: cloudBase,
        local_class_code: current.code,
      }, user.token);
      const cloudCode = result.cloud_code || code;
      const keptBase = getCloudBoardCreds().base || cloudBase;
      setCloudBoardCreds({ base: keptBase, classCode: cloudCode, secret });
      const last = {
        at: new Date().toISOString(),
        students: result.students,
        classCode: cloudCode,
      };
      setCloudSyncLast(last);
      setCloudLast(last);
      await refreshClasses(current.code);
      setCloudError("");
      if (!silent) toast(`名单已同步 · ${result.students} 人`);
      return true;
    } catch (e) {
      if (!handleAuthError(e)) {
        const message = e.message || "名单同步失败";
        setCloudError(silent
          ? `名单自动同步失败：${message}（可点「立即同步名单」重试）`
          : message);
      }
      return false;
    } finally {
      setCloudBusy(false);
    }
  };

  useEffect(() => {
    syncClassRef.current = syncClass;
  });

  useEffect(() => {
    if (!user || !current || !cloudReady) return undefined;
    const classCode = current.code;
    if (autoSyncedFor.current === classCode) return undefined;
    autoSyncedFor.current = classCode;
    initialAutoSyncTimer.current = window.setTimeout(async () => {
      initialAutoSyncTimer.current = null;
      let requestSent = false;
      await syncClassRef.current?.({
        silent: true,
        onRequest: () => { requestSent = true; },
      });
      if (!requestSent && autoSyncedFor.current === classCode) {
        autoSyncedFor.current = null;
      }
    }, 800);
    return () => {
      if (!initialAutoSyncTimer.current) return;
      window.clearTimeout(initialAutoSyncTimer.current);
      initialAutoSyncTimer.current = null;
      if (autoSyncedFor.current === classCode) autoSyncedFor.current = null;
    };
  }, [user, current?.code, cloudReady]);

  const primaryAction = () => {
    if (!current) {
      setMoreOpen(true);
      setCloudError("先在「更多」里建一个班级");
      return;
    }
    if (cloudReady) {
      openBoardWith(api.DEFAULT_SYNC_ADDRESS, cloudCode.trim(), cloudSecret.trim());
    } else {
      setCloudCredsOpen(true);
    }
  };

  const submitCloudSetup = async (event) => {
    event.preventDefault();
    if (await syncClass()) setCloudCredsOpen(false);
  };

  const focusResetSecret = () => {
    if (!cloudReady) return;
    setResetOpen(true);
    window.setTimeout(() => resetSecretLinkRef.current?.focus(), 0);
    toast("口令已保存在本机，改口令请用「重设口令」");
  };

  const resyncClass = async () => {
    await syncClass();
  };

  const resetCloudSecret = async (event) => {
    event.preventDefault();
    if (!current || cloudBusy) return;
    const nextSecret = newSecret.trim();
    if (nextSecret.length < 4 || nextSecret.length > 32) {
      setCloudError("新口令要 4–32 位");
      return;
    }
    if (nextSecret !== confirmSecret.trim()) {
      setCloudError("两次输入的新口令不一致");
      return;
    }
    const saved = getCloudBoardCreds();
    const oldSecret = current.cloud_secret || cloudSecret.trim()
      || (saved.classCode === current.cloud_code ? saved.secret : "");
    if (!oldSecret) {
      setCloudError("这台电脑没有保存原口令，请先在主面板输入原口令");
      return;
    }
    setCloudBusy(true);
    setCloudError("");
    try {
      await api.teacherCloudResetSecret({
        class_code: current.cloud_code || cloudCode.trim(),
        old_secret: oldSecret,
        new_secret: nextSecret,
        base: cloudBase,
        local_class_code: current.code,
      }, user.token);
      setClasses((items) => (items || []).map((item) => (
        item.code === current.code ? { ...item, cloud_secret: nextSecret } : item
      )));
      setCloudSecret(nextSecret);
      setNewSecret("");
      setConfirmSecret("");
      setResetOpen(false);
      setCloudBoardCreds({
        base: cloudBase,
        classCode: current.cloud_code || cloudCode.trim(),
        secret: nextSecret,
      });
      toast("口令已更新，学生也用新口令");
    } catch (e) {
      if (!handleAuthError(e)) setCloudError(e.message || "口令更新失败");
    } finally {
      setCloudBusy(false);
    }
  };

  const findLocalClassByCode = (value) => {
    const wanted = String(value || "").trim().toUpperCase();
    return (classes || []).find((item) => (
      String(item.code || "").toUpperCase() === wanted
      || String(item.cloud_code || "").toUpperCase() === wanted
    )) || null;
  };

  const openDelete = (target) => {
    const code = target?.cloud_code || target?.code || cloudCode.trim();
    const saved = getCloudBoardCreds();
    const secret = target?.cloud_secret
      || (saved.classCode === code ? saved.secret : "")
      || cloudSecret.trim();
    setDeleteConfirmCode("");
    setDeleteError("");
    setDeleteAction("");
    setDeleteProbe(null);
    setCloudError("");
    setDeleteClassCode(code);
    setDeleteSecret(secret);
    setDeleteDialog({ target: target || null });
  };

  const closeDelete = () => {
    if (deleteBusy) return;
    setDeleteDialog(null);
    setDeleteConfirmCode("");
    setDeleteError("");
    setDeleteAction("");
    setDeleteProbe(null);
    setCloudError("");
  };

  const deleteCode = deleteClassCode.trim().toUpperCase();
  const deleteProbeReady = Boolean(
    deleteProbe && deleteProbe.class_code === deleteCode,
  );

  const probeDelete = async () => {
    if (!deleteDialog || deleteBusy) return;
    if (!deleteCode) {
      setDeleteError("先填写班级码");
      return;
    }
    setDeleteBusy(true);
    setDeleteError("");
    setDeleteAction("probe");
    setDeleteProbe(null);
    setDeleteConfirmCode("");
    try {
      const cloud = await api.teacherCloudProbe({
        class_code: deleteCode,
        base: cloudBase,
      }, user.token);
      const local = findLocalClassByCode(deleteCode);
      const impact = local
        ? await api.teacherClassImpact(local.code, user.token)
        : null;
      setDeleteProbe({
        ...cloud,
        class_code: deleteCode,
        class_name: cloud.class_name || impact?.name || local?.name || deleteCode,
        local,
        local_roster: Number(impact?.roster || 0),
      });
    } catch (e) {
      if (!handleAuthError(e)) setDeleteError(e.message || "查询班级失败");
    } finally {
      setDeleteBusy(false);
      setDeleteAction("");
    }
  };

  const confirmDelete = async () => {
    if (!deleteDialog || !deleteProbe || deleteBusy) return;
    if (deleteConfirmCode.trim().toUpperCase() !== deleteCode) {
      setDeleteError("班级码不一致，先核对再删");
      return;
    }
    if (!deleteProbe.exists && !deleteProbe.local) {
      setDeleteError("这个班级码在本机和云端都没有记录");
      return;
    }
    setDeleteBusy(true);
    setDeleteError("");
    setDeleteAction("delete");
    try {
      if (deleteProbe.exists) {
        const secret = deleteSecret.trim();
        if (!secret) {
          setDeleteError("口令不对，删除班级需要班级口令");
          return;
        }
        await api.teacherCloudDelete({
          class_code: deleteCode,
          secret,
          base: cloudBase,
          ...(deleteProbe.local
            ? { local_class_code: deleteProbe.local.code }
            : {}),
        }, user.token);
        toast("班级已删除，学生要重新加班级");
      } else {
        await api.deleteTeacherClass(deleteProbe.local.code, user.token);
        toast("云端没有这个班，只清理了本机记录");
      }
      setDeleteDialog(null);
      const rows = await refreshClasses(
        selected === deleteProbe.local?.code ? "" : selected,
      );
      if (!rows.length) setMoreOpen(true);
    } catch (e) {
      if (!handleAuthError(e)) setDeleteError(e.message || "删除失败");
    } finally {
      setDeleteBusy(false);
      setDeleteAction("");
    }
  };
  const createLesson = async () => {
    if (!lessonName.trim()) return;
    try {
      const created = await api.createClass(lessonName.trim(), user.token);
      setLessonName("");
      await refreshClasses(created.code);
      toast(`班级码：${created.code}，接着设口令就能同步名单`);
    } catch (e) {
      if (!handleAuthError(e)) setCloudError(e.message || "建班失败");
    }
  };

  if (authExpired) {
    return <AuthExpiredNotice detail="教师登录态已经过期，请重新登录后查看班级。" />;
  }
  if (!user || (user.role !== "teacher" && !getAdminToken())) {
    return (
      <div className="container-narrow" style={{ textAlign: "center" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0 }}>
            <div className="label">教师</div>
            <h1 className="h1" style={{ marginTop: 8, fontSize: 26 }}>教师账号由管理员创建</h1>
          </div>
          <button type="button" className="btn btn-sm btn-quiet" style={{ marginLeft: "auto", flex: "none" }}
            onClick={() => nav(prevPath("/", ["/teacher"]))}>退出教师入口</button>
        </div>
        <p className="lead" style={{ marginTop: 10 }}>
          教师不开放自助注册，避免谁都能看到全班数据。拿到昵称和密码后，用普通登录入口登进来，这里就会出现你的班级。
        </p>
        <Link to="/login" className="btn btn-primary btn-lg" style={{ marginTop: 20 }}>去登录</Link>
      </div>
    );
  }
  if (classesFor !== user.user_id) {
    return <div className="container"><div className="loading">正在读取班级数据…</div></div>;
  }

  return (
    <div className="container teacher-page teacher-unified">
      <style>{`
        body.teacher-unified-page .masthead .sound-toggle,
        body.teacher-unified-page .footer button { display: none !important; }
        .teacher-unified-primary { max-width: 880px; margin: 18px auto 0; padding: 22px;
          border: 1px solid var(--line); border-radius: 14px; background: var(--paper); }
        .teacher-unified-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          gap: 14px; margin-top: 16px; }
        .teacher-secret-wrap { position: relative; display: flex; align-items: center; }
        .teacher-secret-wrap .input { width: 100%; }
        .teacher-secret-input.is-preview {
          padding-right: 66px; cursor: pointer; caret-color: transparent;
          background: #f8fafc; color: var(--ink-2); letter-spacing: .08em;
        }
        .teacher-secret-toggle {
          position: absolute; right: 5px; height: 28px; min-height: 28px;
          padding: 0 9px; border-radius: 7px; border: 1px solid var(--line);
          background: var(--paper); color: var(--ink-2); cursor: pointer;
          font-size: 12px;
        }
        .teacher-secret-toggle:hover { border-color: var(--accent); color: var(--accent); }
        .teacher-secret-hint { color: var(--ink-3); font-size: 12px; line-height: 1.45; }
        .teacher-secret-reset:focus {
          outline: 2px solid var(--accent); outline-offset: 3px;
          border-radius: 4px; color: var(--accent);
        }
        .teacher-unified-actions { display: flex; align-items: center; gap: 12px;
          flex-wrap: wrap; margin-top: 14px; }
        .teacher-unified-more { max-width: 880px; margin: 16px auto 0; padding: 20px;
          border: 1px solid var(--line); border-radius: 14px; background: var(--paper); }
        .teacher-unified-more .teacher-grid { margin-top: 18px; }
        .teacher-class-line { display: flex; align-items: center; gap: 8px; padding: 7px 0;
          border-bottom: 1px solid var(--line); }
        .teacher-class-line .tree-chapter { flex: 1; min-width: 0; }
        .teacher-unified .side-title { margin-top: 22px; }
        @media (max-width: 640px) { .teacher-unified-fields { grid-template-columns: 1fr; } }
      `}</style>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div className="label">教师</div>
          <h1 className="h1" style={{ marginTop: 6 }}>一个班级码，一套口令</h1>
        </div>
        <button type="button" className="btn btn-sm btn-quiet" style={{ marginLeft: "auto", flex: "none" }}
            onClick={() => nav(prevPath("/", ["/teacher"]))}>退出教师入口</button>
      </div>
      <p className="lead" style={{ marginTop: 8 }}>
        老师和学生都用同一组班级码和口令；名单同步后，直接进入班级看板。
      </p>

      {!section && (
      <section className="teacher-unified-primary">

        <div className="teacher-unified-fields">
          <label className="sync-field">
            <span>班级码</span>
            <input
              className="input"
              value={cloudCode}
              onChange={(e) => setCloudCode(e.target.value)}
              autoComplete="off"
              placeholder="DEMO99"
            />
          </label>
          <div className="sync-field">
            <label htmlFor="teacher-cloud-secret">口令</label>
            <div className="teacher-secret-wrap">
              <input
                id="teacher-cloud-secret"
                className={`input teacher-secret-input${cloudReady ? " is-preview" : ""}`}
                type={cloudReady ? "text" : "password"}
                value={cloudReady
                  ? (cloudSecretVisible ? cloudSecret : "••••••••")
                  : cloudSecret}
                onChange={cloudReady
                  ? undefined
                  : (e) => setCloudSecret(e.target.value)}
                onClick={cloudReady ? focusResetSecret : undefined}
                readOnly={cloudReady}
                autoComplete="off"
                aria-describedby={cloudReady ? "teacher-cloud-secret-hint" : undefined}
                placeholder="4–32 位，想设什么都可以"
              />
              {cloudReady && (
                <button
                  type="button"
                  className="teacher-secret-toggle"
                  aria-label={cloudSecretVisible ? "隐藏口令" : "显示口令"}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setCloudSecretVisible((value) => !value)}
                >
                  {cloudSecretVisible ? "隐藏" : "显示"}
                </button>
              )}
            </div>
            {cloudReady && (
              <span id="teacher-cloud-secret-hint" className="teacher-secret-hint">
                已保存在本机；要改口令点上方『忘记口令？重设』
              </span>
            )}
          </div>
        </div>
        <div className="teacher-unified-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={primaryAction}
            disabled={!current}
          >
            {cloudReady ? "进入班级看板" : "开通云端"}
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => setMoreOpen((value) => !value)}
            aria-expanded={moreOpen}
          >
            {moreOpen ? "收起 ▴" : "更多 ▾"}
          </button>
          {cloudReady && (
            <a
              ref={resetSecretLinkRef}
              href="#reset-secret"
              className="xs dim teacher-secret-reset"
              onClick={(e) => {
                e.preventDefault();
                setResetOpen((value) => !value);
              }}
            >
              忘记口令？重设
            </a>
          )}
        </div>
        {cloudLast?.at && (
          <div className="xs dim" style={{ marginTop: 10 }}>
            上次同步：{cloudSyncTime(cloudLast.at)} · {cloudLast.students || 0} 人
          </div>
        )}
        {cloudError && (
          <div className="notice" role="alert" style={{ marginTop: 12, borderLeftColor: "var(--bad)" }}>
            {cloudError}
          </div>
        )}
      </section>
      )}

      {cloudCredsOpen && (
        <Modal title="开通云端" onClose={() => setCloudCredsOpen(false)} width={480}>
          <form onSubmit={submitCloudSetup}>
            <p className="sm dim" style={{ marginTop: 0, marginBottom: 18, lineHeight: 1.8 }}>
              填一次班级码和口令即可开通云端；之后名单有变化会自动同步。
            </p>
            <div className="field">
              <label htmlFor="teacher-open-cloud-code">班级码</label>
              <input
                id="teacher-open-cloud-code"
                className="input"
                value={cloudCode}
                onChange={(e) => setCloudCode(e.target.value)}
                autoComplete="off"
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="teacher-open-cloud-secret">口令</label>
              <input
                id="teacher-open-cloud-secret"
                className="input"
                type="password"
                value={cloudSecret}
                onChange={(e) => setCloudSecret(e.target.value)}
                autoComplete="off"
              />
            </div>
            {cloudError && (
              <div className="xs" role="alert" style={{ color: "var(--bad)", marginBottom: 12 }}>
                {cloudError}
              </div>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => setCloudCredsOpen(false)}
                disabled={cloudBusy}
              >
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={cloudBusy}>
                {cloudBusy ? "正在开通…" : "开通云端"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {resetOpen && (
        <form
          id="reset-secret"
          className="teacher-unified-more"
          onSubmit={resetCloudSecret}
        >
          <div className="side-title" style={{ marginTop: 0 }}>重设口令</div>
          <p className="xs dim">
            保存的口令会用于验证；更新后老师和学生立刻都改用新口令。
          </p>
          <div className="teacher-unified-fields">
            <label className="sync-field">
              <span>新口令</span>
              <input
                className="input"
                type="password"
                value={newSecret}
                onChange={(e) => setNewSecret(e.target.value)}
                autoComplete="new-password"
              />
            </label>
            <label className="sync-field">
              <span>确认新口令</span>
              <input
                className="input"
                type="password"
                value={confirmSecret}
                onChange={(e) => setConfirmSecret(e.target.value)}
                autoComplete="new-password"
              />
            </label>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={cloudBusy}>
              {cloudBusy ? "正在更新…" : "更新口令"}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setResetOpen(false)}
              disabled={cloudBusy}
            >
              取消
            </button>
          </div>
        </form>
      )}

      {(moreOpen || section) && (
        <section className="teacher-unified-more" style={{ maxWidth: section === "review" ? 1120 : 880, marginLeft: "auto", marginRight: "auto" }}>
          {section && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
              <button type="button" className="btn btn-sm btn-quiet" onClick={() => nav("/teacher")}>
                ← 返回
              </button>
            </div>
          )}

          {!section && (
            <>
              <div className="side-title" style={{ marginTop: 0 }}>更多</div>
              <div className="teacher-hub">
                {TEACHER_TILES.map((tile) => (
                  <button
                    key={tile.to}
                    type="button"
                    className="settings-hub-card tile-card"
                    onClick={() => nav(tile.to)}
                  >
                    <span className="tile-icon" style={{ "--tile-a": tile.a, "--tile-b": tile.b }}>{tile.icon}</span>
                    <strong>{tile.title}</strong>
                    <span>{tile.desc}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {section === "publish" && (
            <>
              <QbankPublishBlock
                current={current}
                classes={classes}
                cloudCode={cloudCode}
                cloudSecret={cloudSecret}
                user={user}
                toast={toast}
                refreshKey={qbankPublishRefresh}
              />
              <div className="rule" style={{ margin: "24px 0 14px" }} />
              <div className="dim xs" style={{ marginBottom: 16, lineHeight: 1.6 }}>
                上面处理本班所有改动（包括撤下已删题）；下面只管理最近 30 天导入的题。
              </div>
              <TeacherPublishBlock
                current={current}
                classes={classes}
                cloudCode={cloudCode}
                cloudSecret={cloudSecret}
                user={user}
                toast={toast}
                onDeleted={() => setQbankPublishRefresh((value) => value + 1)}
              />
            </>
          )}

          {section === "class" && (
            <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            <button type="button" className="btn" onClick={resyncClass} disabled={cloudBusy || !current}>
              {cloudBusy ? "正在同步…" : "立即同步名单"}
            </button>
            <button type="button" className="btn" onClick={() => setResetOpen(true)} disabled={!current}>
              重设口令
            </button>
            <button
              type="button"
              className="btn btn-bad"
              onClick={() => openDelete(current)}
              disabled={!current}
            >
              删除班级
            </button>
          </div>
          {err && (
            <div className="notice" style={{ marginTop: 12, borderLeftColor: "var(--bad)" }}>{err}</div>
          )}
          <div className="teacher-grid">
            <div>
              <div className="side-title" style={{ marginTop: 0 }}>我的班级</div>
              {(classes || []).map((item) => (
                <div key={item.code} className="teacher-class-line">
                  <button
                    type="button"
                    className={`tree-chapter ${selected === item.code ? "on" : ""}`}
                    onClick={() => switchClass(item.code)}
                  >
                    <span>{item.name}</span>
                    <span className="tree-count">{rosterCountLabel(item)}</span>
                  </button>
                  <DropdownMenu
                    label="⋯"
                    ariaLabel={`管理班级 ${item.name}`}
                    triggerClassName="btn btn-sm btn-quiet"
                    items={[
                      {
                        label: "删除班级",
                        danger: true,
                        onSelect: () => openDelete(item),
                      },
                    ]}
                  />
                </div>
              ))}
              {(classes || []).length === 0 && (
                <div className="dim sm">还没有班级，先在下面建一个。</div>
              )}
              <div style={{ display: "flex", gap: 6, marginTop: 16 }}>
                <input
                  className="input"
                  placeholder="新建班级名"
                  value={lessonName}
                  onChange={(e) => setLessonName(e.target.value)}
                />
                <button type="button" className="btn" onClick={createLesson}>建班</button>
              </div>
            </div>

            <div style={{ minWidth: 0 }}>
              {current && overview && overviewFor?.uid === user.user_id
                && overviewFor?.code === current.code ? (
                  <>
                    <div className="side-title" style={{ margin: 0 }}>班级码</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
                      <span className="serif" style={{ fontSize: 26, letterSpacing: ".1em" }}>{current.code}</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-quiet"
                        onClick={() => {
                          if (navigator.clipboard) navigator.clipboard.writeText(current.code);
                          toast("已复制班级码");
                        }}
                      >
                        复制
                      </button>
                    </div>
                    <div className="dim xs" style={{ marginTop: 10 }}>把码发给学生，注册时填上就归到这个班</div>
                    <div className="dim xs" style={{ marginTop: 4 }}>
                      {rosterCountLabel(current)} · 云端{current.cloud_secret ? "已开通" : "未开通"}
                    </div>
                  </>
                ) : (
                  <div className="dim sm">
                    {current ? "正在读取班级数据…" : "先建一个班级。"}
                  </div>
                )}
            </div>
          </div>
            </>
          )}

          {section === "review" && current && (
            <ReviewList
              classCode={current.code}
              user={user}
              toast={toast}
              handleAuthError={handleAuthError}
            />
          )}

          {section === "reports" && current && (
            <TeacherReportsBlock
              current={current}
              cloudCode={cloudCode}
              cloudSecret={cloudSecret}
              user={user}
              toast={toast}
            />
          )}

          {section === "roster" && (
          <StudentRoster
            classes={classes || []}
            cur={current?.code || null}
            user={user}
            onClassChange={switchClass}
            handleAuthError={handleAuthError}
            toast={toast}
            onChanged={scheduleAutoSync}
          />
          )}
        </section>
      )}

      {deleteDialog && (
        <Modal
          title="删除班级"
          onClose={closeDelete}
          width={500}
        >
          <p className="sm" style={{ marginTop: 0, lineHeight: 1.8 }}>
            输入班级码和口令，先核对要删除的名单。确认后会一起删除这个班的名单和作答，
            学生要重新加班级，此操作不可撤销。
          </p>
          <div className="teacher-unified-fields">
            <label className="sync-field">
              <span>班级码</span>
              <input
                id="delete-class-code"
                className="input"
                value={deleteClassCode}
                onChange={(e) => {
                  setDeleteClassCode(e.target.value);
                  setDeleteProbe(null);
                  setDeleteConfirmCode("");
                  setDeleteError("");
                }}
                autoComplete="off"
                autoFocus
              />
            </label>
            <label className="sync-field">
              <span>口令</span>
              <input
                id="delete-class-secret"
                className="input"
                type="password"
                value={deleteSecret}
                onChange={(e) => {
                  setDeleteSecret(e.target.value);
                  setDeleteError("");
                }}
                autoComplete="off"
              />
            </label>
          </div>

          {deleteError && (
            <div className="xs" role="alert" style={{ color: "var(--bad)", margin: "12px 0" }}>
              {deleteError}
            </div>
          )}

          {deleteProbeReady && (
            <div className="notice notice-accent" style={{ margin: "12px 0" }}>
              {deleteProbe.exists ? (
                <>
                  将删除『{deleteProbe.class_name}』：云端 {Number(deleteProbe.roster || 0)} 人名单
                  · 本机 {Number(deleteProbe.local_roster || 0)} 人名单，学生要重新加班级，此操作不可撤销
                </>
              ) : deleteProbe.local ? (
                <>云端没有这个班，将只清理本机记录：『{deleteProbe.class_name}』
                  · 本机 {Number(deleteProbe.local_roster || 0)} 人名单，此操作不可撤销</>
              ) : (
                <>这个班级码在本机和云端都没有记录</>
              )}
            </div>
          )}

          {deleteProbeReady && (
            <div className="field">
              <label htmlFor="delete-class-confirm">输入班级码确认</label>
              <input
                id="delete-class-confirm"
                className="input"
                value={deleteConfirmCode}
                onChange={(e) => setDeleteConfirmCode(e.target.value)}
                autoComplete="off"
              />
            </div>
          )}

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap", marginTop: 24 }}>
            <button type="button" className="btn btn-sm btn-quiet" onClick={closeDelete} disabled={deleteBusy}>
              取消
            </button>
            {!deleteProbeReady && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={probeDelete}
                disabled={deleteBusy || !deleteCode}
              >
                {deleteAction === "probe" ? "正在核对…" : "下一步"}
              </button>
            )}
            {deleteProbeReady && (
              <button
                type="button"
                className="btn btn-bad"
                onClick={confirmDelete}
                disabled={
                  deleteBusy
                  || !deleteConfirmCode.trim()
                  || (!deleteProbe.exists && !deleteProbe.local)
                }
              >
                {deleteAction === "delete" ? "正在删除…" : "确认删除班级"}
              </button>
            )}
          </div>
        </Modal>
      )}
      {editing && (
        <Editor
          id={editing}
          userToken={user.token}
          onClose={() => setEditing(null)}
          onSaved={() => {
            if (current) {
              api.teacherOverview(current.code, user.token)
                .then(setOverview)
                .catch(() => {});
            }
          }}
        />
      )}
    </div>
  );
}
