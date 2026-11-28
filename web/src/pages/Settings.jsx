import React, { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import * as api from "../lib/api";
import { useApp } from "../App";
import {
  getLlm, setLlm, clearLlm, getAdminToken, setAdminToken, clearAllLocal, maskKey, getUser,
  subscribeAdmin, getSyncSettings, setSyncSettings, getSyncLastResult, setSyncLastResult,
  getSyncDeviceUuid, getStudentQbankSettings, getQbankLastUpdateAt, setQbankLastUpdateAt,
} from "../lib/store";
import Modal from "../components/Modal";
import Hint from "../components/Hint";
import MyBankPanel from "../components/MyBankPanel";
import DifficultyBar from "../components/DifficultyBar";
import Formula from "../components/Formula";
import AuthExpiredNotice from "../components/AuthExpiredNotice";
import SoftwareUpdateCard from "../components/SoftwareUpdateCard";
import { getLevel, play, setLevel, SOUND_LEVEL_EVENT } from "../lib/sound";

const syncLocalMemory = new Map();

function readSyncLocal(key) {
  if (syncLocalMemory.has(key)) return syncLocalMemory.get(key);
  try {
    const value = window.localStorage.getItem(key) || "";
    syncLocalMemory.set(key, value);
    return value;
  } catch (e) {
    return "";
  }
}

function writeSyncLocal(key, value) {
  const text = String(value ?? "");
  syncLocalMemory.set(key, text);
  try {
    window.localStorage.setItem(key, text);
  } catch (e) {
    /* 隐私模式下保存失败不影响本次提交 */
  }
}

function readSyncDraft() {
  const raw = readSyncLocal("gaoshu.syncDraft");
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw);
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) return null;
    return {
      classCode: typeof draft.classCode === "string" ? draft.classCode : "",
      secret: typeof draft.secret === "string" ? draft.secret : "",
      studentNo: typeof draft.studentNo === "string" ? draft.studentNo : "",
      realName: typeof draft.realName === "string" ? draft.realName : "",
    };
  } catch (e) {
    return null;
  }
}

function writeSyncDraft(draft) {
  writeSyncLocal("gaoshu.syncDraft", JSON.stringify({
    classCode: String(draft.classCode ?? ""),
    secret: String(draft.secret ?? ""),
    studentNo: String(draft.studentNo ?? ""),
    realName: String(draft.realName ?? ""),
  }));
}

function parseTeacherCredentialText(text) {
  const normalized = String(text || "").replace(/\r\n?/g, "\n");
  const classMatch = normalized.match(/班级码\s*[：:]?\s*([A-Za-z0-9_-]+)/i);
  const secretMatch = normalized.match(/(?:学生口令|管理口令|班级口令|口令)\s*[：:]?\s*([^\s，,。；;]+)/i);
  return {
    classCode: classMatch?.[1]?.trim().toUpperCase() || "",
    secret: secretMatch?.[1]?.trim() || "",
  };
}

function formatQbankUpdateTime(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return "";
  const pad = (number) => String(number).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function Settings() {
  const { user, authExpired, toast, doLogout, soundOn, toggleSound } = useApp();
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const saved = getLlm();
  const [key, setKey] = useState("");   // 已保存的 Key 不回显明文
  const [base, setBase] = useState(saved.base || "");
  const [model, setModel] = useState(saved.model || "");
  const [show, setShow] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmClearKey, setConfirmClearKey] = useState(false);

  // 老师的折叠题留在设置页正文里直接看得见（老师刷题时顺手折叠，要能马上找到在哪恢复）。
  // 学生的折叠题放进「修改我的题库」面板，正文不再重复列一份。
  const showHiddenInline = user?.role === "teacher";
  const [hiddenList, setHiddenList] = useState([]);
  const [hiddenLoading, setHiddenLoading] = useState(true);
  const [hiddenError, setHiddenError] = useState("");
  const [hiddenTick, setHiddenTick] = useState(0);

  useEffect(() => {
    let alive = true;
    if (!showHiddenInline) {
      setHiddenLoading(false);
      return () => { alive = false; };
    }
    setHiddenLoading(true);
    setHiddenError("");
    api.profile(user.user_id)
      .then((profile) => {
        if (!alive) return;
        setHiddenList(Array.isArray(profile.hidden) ? profile.hidden : []);
      })
      .catch((e) => {
        if (alive) setHiddenError(e.message);
      })
      .finally(() => {
        if (alive) setHiddenLoading(false);
      });
    return () => { alive = false; };
  }, [showHiddenInline, user, hiddenTick]);

  const restoreHidden = async (qid) => {
    try {
      await api.unhideQuestion(qid, user.user_id);
      setHiddenList((current) => current.filter((item) => item.id !== qid));
      toast("已恢复显示");
    } catch (e) {
      toast(e.message);
    }
  };
  const [admin, setAdmin] = useState(getAdminToken());
  const [adminBusy, setAdminBusy] = useState(false);
  const [halfLifeDays, setHalfLifeDays] = useState("10");
  const [halfLifeBusy, setHalfLifeBusy] = useState(false);
  const [soundLevel, setSoundLevel] = useState(getLevel());
  const syncSaved = getSyncSettings();
  const syncAddress = api.DEFAULT_SYNC_ADDRESS;
  const syncDraft = readSyncDraft();
  const syncInitial = syncDraft || {
    classCode: String(syncSaved?.classCode || ""),
    secret: readSyncLocal("gaoshu.syncSecret"),
    studentNo: readSyncLocal("gaoshu.syncStudentNo"),
    realName: readSyncLocal("gaoshu.syncRealName"),
  };
  const [syncClassCode, setSyncClassCode] = useState(syncInitial.classCode);
  const [syncSecret, setSyncSecret] = useState(syncInitial.secret);
  const [syncStudentNo, setSyncStudentNo] = useState(syncInitial.studentNo);
  const [syncRealName, setSyncRealName] = useState(syncInitial.realName);
  const [syncLocked, setSyncLocked] = useState(() => {
    const savedLock = readSyncLocal("gaoshu.syncLocked");
    if (savedLock === "1") return true;
    if (savedLock === "0") return false;
    return Object.values(syncInitial).some((value) => String(value).length > 0);
  });
  const [syncLast, setSyncLast] = useState(getSyncLastResult());
  const [syncSaving, setSyncSaving] = useState(false);
  const [syncSubmitting, setSyncSubmitting] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [syncCooldown, setSyncCooldown] = useState(false);
  const [syncPasteOpen, setSyncPasteOpen] = useState(false);
  const [syncPasteText, setSyncPasteText] = useState("");
  const [syncPasteBusy, setSyncPasteBusy] = useState(false);
  const [qbankSettings, setQbankSettings] = useState(getStudentQbankSettings);
  const [qbankStatus, setQbankStatus] = useState(null);
  const [qbankStatusLoading, setQbankStatusLoading] = useState(false);
  const [qbankLastAt, setQbankLastAt] = useState(getQbankLastUpdateAt);
  const [qbankChecking, setQbankChecking] = useState(false);
  const [qbankSwitchConfirm, setQbankSwitchConfirm] = useState(false);
  const [activePanel, setActivePanel] = useState(
    () => searchParams.get("mybank") === "1" ? "mybank" : "",
  );
  const closePanel = () => {
    setActivePanel("");
    if (searchParams.get("mybank")) {
      const next = new URLSearchParams(searchParams);
      next.delete("mybank");
      setSearchParams(next, { replace: true });
    }
  };

  const updateSyncField = (field, value) => {
    const next = {
      classCode: syncClassCode,
      secret: syncSecret,
      studentNo: syncStudentNo,
      realName: syncRealName,
      [field]: value,
    };
    if (field === "classCode") setSyncClassCode(value);
    if (field === "secret") setSyncSecret(value);
    if (field === "studentNo") setSyncStudentNo(value);
    if (field === "realName") setSyncRealName(value);
    writeSyncDraft(next);
    writeSyncLocal("gaoshu.syncLocked", syncLocked ? "1" : "0");
  };

  const toggleSyncLock = () => {
    setSyncLocked((locked) => {
      const next = !locked;
      writeSyncLocal("gaoshu.syncLocked", next ? "1" : "0");
      return next;
    });
  };

  useEffect(() => subscribeAdmin(() => setAdmin(getAdminToken())), []);

  useEffect(() => {
    if (searchParams.get("mybank") === "1" && user?.role === "student") {
      setActivePanel("mybank");
    }
  }, [searchParams, user?.role]);

  useEffect(() => {
    const syncLevel = () => setSoundLevel(getLevel());
    window.addEventListener(SOUND_LEVEL_EVENT, syncLevel);
    window.addEventListener("storage", syncLevel);
    return () => {
      window.removeEventListener(SOUND_LEVEL_EVENT, syncLevel);
      window.removeEventListener("storage", syncLevel);
    };
  }, []);

  useEffect(() => {
    if (!syncCooldown) return undefined;
    const timer = window.setTimeout(() => setSyncCooldown(false), 30000);
    return () => window.clearTimeout(timer);
  }, [syncCooldown]);

  useEffect(() => {
    let alive = true;
    if (!user || activePanel !== "sync") {
      setQbankStatus(null);
      setQbankStatusLoading(false);
      return () => { alive = false; };
    }
    setQbankStatusLoading(true);
    api.qbankStatus()
      .then((result) => {
        if (alive) setQbankStatus(result);
      })
      .catch(() => {
        if (alive) setQbankStatus(null);
      })
      .finally(() => {
        if (alive) setQbankStatusLoading(false);
      });
    return () => { alive = false; };
  }, [user, activePanel]);

  useEffect(() => {
    let alive = true;
    setHalfLifeDays("10");
    if (!user) return () => { alive = false; };
    api.getMasterySettings()
      .then((r) => {
        if (alive) setHalfLifeDays(String(r.half_life_days));
      })
      .catch((e) => {
        if (alive && !api.isAuthExpired(e)) toast(e.message);
      });
    return () => { alive = false; };
  }, [user]);

  const save = () => {
    setLlm({ key: key.trim() || saved.key || "", base: base.trim(), model: model.trim() });
    play("ok");
    toast("已保存到这台设备");
  };

  const test = async () => {
    setTesting(true); setTestMsg(null);
    try {
      const r = await api.aiPing(key.trim(), base.trim(), model.trim());
      setTestMsg({ ok: r.ok, text: r.message });
      play(r.ok ? "ok" : "warn");
    } catch (e) {
      setTestMsg({ ok: false, text: e.message });
      play("warn");
    } finally { setTesting(false); }
  };

  const saveAdmin = async () => {
    const t = admin.trim();
    if (!t) {
      setAdminToken("");
      toast("已清除管理员口令");
      return;
    }
    setAdminBusy(true);
    try {
      await api.adminQueue(t);
      setAdminToken(t);
      play("ok");
      toast("口令已验证，正在进入运营页");
      setActivePanel("");
      nav("/admin/import");
    } catch (e) {
      play("warn");
      toast(e.message);
    } finally {
      setAdminBusy(false);
    }
  };

  const saveHalfLife = async () => {
    setHalfLifeBusy(true);
    try {
      const n = Number(halfLifeDays);
      const r = await api.updateMasterySettings(
        Number.isFinite(n) && halfLifeDays.trim() !== "" ? n : halfLifeDays,
      );
      setHalfLifeDays(String(r.half_life_days));
      play("ok");
      toast(`已保存，档案页的「7 天后约多少」已按 ${r.half_life_days} 天重算`);
    } catch (e) {
      play("warn");
      toast(e.message);
    } finally {
      setHalfLifeBusy(false);
    }
  };

  const saveSync = async () => {
    const address = syncAddress;
    const classCode = syncClassCode.trim().toUpperCase();
    const secret = syncSecret.trim();
    const studentNo = syncStudentNo.trim();
    const realName = syncRealName.trim();
    if (!classCode) {
      toast("先填班级码");
      return;
    }
    setSyncSaving(true);
    setSyncError("");
    try {
      await api.syncPing(address);
      setSyncClassCode(classCode);
      setSyncSecret(secret);
      setSyncStudentNo(studentNo);
      setSyncRealName(realName);
      setSyncSettings({ address, classCode });
      writeSyncLocal("gaoshu.syncSecret", secret);
      writeSyncLocal("gaoshu.syncStudentNo", studentNo);
      writeSyncLocal("gaoshu.syncRealName", realName);
      writeSyncDraft({ classCode, secret, studentNo, realName });
      writeSyncLocal("gaoshu.syncLocked", syncLocked ? "1" : "0");
      setQbankSettings(getStudentQbankSettings());
      play("ok");
      toast("服务地址可用");
    } catch (e) {
      play("warn");
      setSyncError(e.message);
      toast(e.message);
    } finally {
      setSyncSaving(false);
    }
  };

  const applyTeacherCredentialText = (text) => {
    const parsed = parseTeacherCredentialText(text);
    if (!parsed.classCode) {
      toast("没认出班级码，手动填一个");
      return false;
    }
    const next = {
      classCode: parsed.classCode,
      secret: parsed.secret || syncSecret,
      studentNo: syncStudentNo,
      realName: syncRealName,
    };
    setSyncClassCode(next.classCode);
    setSyncSecret(next.secret);
    setSyncStudentNo(next.studentNo);
    setSyncRealName(next.realName);
    writeSyncDraft(next);
    writeSyncLocal("gaoshu.syncLocked", syncLocked ? "1" : "0");
    toast(`已填入班级码 ${parsed.classCode}${parsed.secret ? "" : "；口令请手动填写"}`);
    return true;
  };

  const pasteTeacherCredential = async () => {
    setSyncPasteBusy(true);
    try {
      if (!navigator.clipboard?.readText) throw new Error("clipboard_unavailable");
      const text = await navigator.clipboard.readText();
      if (!text.trim()) throw new Error("clipboard_empty");
      applyTeacherCredentialText(text);
    } catch (e) {
      setSyncPasteText("");
      setSyncPasteOpen(true);
    } finally {
      setSyncPasteBusy(false);
    }
  };

  const applyPastedCredential = () => {
    if (applyTeacherCredentialText(syncPasteText)) setSyncPasteOpen(false);
  };

  const submitSync = async () => {
    if (!user) {
      const msg = "先登录，提交的是你这个账号的记录";
      setSyncError(msg);
      toast(msg);
      return;
    }
    if (user.role !== "student") return;
    const address = syncAddress;
    const classCode = syncClassCode.trim().toUpperCase();
    const secret = syncSecret.trim();
    const studentNo = syncStudentNo.trim();
    const realName = syncRealName.trim();
    const isCloud = /^https:\/\//i.test(address);
    if (!classCode) {
      const msg = "先填班级码";
      setSyncError(msg);
      toast(msg);
      return;
    }
    if (isCloud && !secret) {
      const msg = "先填老师给的班级口令";
      setSyncError(msg);
      toast(msg);
      return;
    }
    if (isCloud && (!studentNo || !realName)) {
      const msg = "先填学号和姓名，提交时要核对名单";
      setSyncError(msg);
      toast(msg);
      return;
    }
    setSyncSubmitting(true);
    setSyncError("");
    try {
      const records = await api.myAttempts();
      const items = Array.isArray(records.items) ? records.items : [];
      const chunks = [];
      for (let i = 0; i < items.length; i += 5000) chunks.push(items.slice(i, i + 5000));
      if (chunks.length === 0) chunks.push([]);
      let accepted = 0;
      let duplicated = 0;
      for (const attempts of chunks) {
        const result = await api.syncReceive(address, {
          class_code: classCode,
          device_uuid: getSyncDeviceUuid(),
          nickname: user.nickname,
          app_version: "1.5",
          student_no: studentNo,
          real_name: realName,
          attempts,
        }, secret);
        accepted += Number(result.accepted || 0);
        duplicated += Number(result.duplicated || 0);
      }
      const result = {
        at: new Date().toISOString(),
        accepted,
        duplicated,
      };
      setSyncLast(result);
      setSyncLastResult(result);
      play("ok");
      toast(`成功 ${accepted} 条 · 重复 ${duplicated} 条`);
    } catch (e) {
      play("warn");
      const msg = e.status === 429 ? "尝试次数过多，请 10 分钟后再试" : e.message;
      setSyncError(msg);
      toast(msg);
      if (e.status === 429) setSyncCooldown(true);
    } finally {
      setSyncSubmitting(false);
    }
  };

  const runQbankUpdate = async () => {
    if (!user || qbankChecking) return;
    setQbankChecking(true);
    try {
      const result = await api.applyQbankUpdates({
        address: qbankSettings.address || api.DEFAULT_SYNC_ADDRESS,
        classCode: qbankSettings.classCode,
        secret: qbankSettings.secret,
        userId: user.user_id,
        token: user.token,
      });
      const updated = Number(result.classUpdated || 0) + Number(result.globalUpdated || 0);
      if (result.ok && (updated > 0 || result.switched)) {
        setQbankLastUpdateAt(result.updatedAt);
        setQbankLastAt(result.updatedAt);
        setQbankStatus((current) => ({
          ...(current || {}),
          class_code: qbankSettings.classCode || "",
          applied_seq: result.classSeq,
          applied_global_seq: result.globalSeq,
        }));
        api.qbankStatus().then(setQbankStatus).catch(() => {});
      }
      if (result.switched) {
        toast("已切换到新班级，本机题库已换成该班版本");
      } else if (result.ok && updated > 0) {
        toast(`题库已更新 ${updated} 处`);
      } else if (result.ok) {
        toast("已经是最新的");
      } else {
        toast("暂时连不上，稍后再试");
      }
    } catch (e) {
      toast("暂时连不上，稍后再试");
    } finally {
      setQbankChecking(false);
    }
  };

  const checkQbankUpdates = async () => {
    if (!user || qbankChecking) return;
    try {
      const status = await api.qbankStatus();
      const currentClassCode = String(status?.class_code || "").trim().toUpperCase();
      if (qbankSettings.classCode && qbankSettings.classCode !== currentClassCode) {
        setQbankSwitchConfirm(true);
        return;
      }
      await runQbankUpdate();
    } catch (e) {
      toast("暂时连不上，稍后再试");
    }
  };

  const confirmQbankSwitch = async () => {
    setQbankSwitchConfirm(false);
    await runQbankUpdate();
  };

  const syncVisible = !user || user.role === "student";
  const syncTime = syncLast?.at
    ? new Date(syncLast.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
    : "";
  const qbankUpdateTime = formatQbankUpdateTime(qbankLastAt);

  if (authExpired) {
    return <AuthExpiredNotice detail="登录失效后不会清除管理员口令，重新登录即可继续使用本页功能。" />;
  }

  return (
    <div className="container-narrow">
      <div className="label">设置</div>
      <h1 className="h1" style={{ marginTop: 6 }}>只影响这台设备</h1>

      <SoftwareUpdateCard onToast={toast} />

      <div className="settings-hub">
        {syncVisible && (
          <button type="button" className="settings-hub-card" onClick={() => setActivePanel("sync")}>
            <strong>提交给老师</strong>
            <span>填班级码、口令、学号姓名，一键提交学习记录</span>
          </button>
        )}
        <button type="button" className="settings-hub-card" onClick={() => setActivePanel("ai")}>
          <strong>AI 用的 Key</strong>
          <span>{user?.role === "teacher"
            ? (saved.key ? "已配置：可讲题、可分析作答，导入题库时还能自动标知识点和难度、补解析、修公式" : "没配置：AI 讲题、分析和导入题库的自动标注都用不了")
            : (saved.key ? "已配置：可讲题，导入题库时还能自动标知识点和难度、补解析" : "没配置：AI 讲题用不了，自己导入题目时也没法自动标知识点和难度")}</span>
        </button>
        {user?.role === "student" ? (
          <button
            type="button"
            id="mybank"
            className="settings-hub-card"
            onClick={() => setActivePanel("mybank")}
          >
            <strong>修改我的题库</strong>
            <span>导入自己的题、删掉自己导入的题、恢复折叠的题</span>
          </button>
        ) : (
        <button type="button" className="settings-hub-card" onClick={() => setActivePanel("admin")}>
          <strong>管理员口令</strong>
          <span>{admin ? "已进入管理员模式，点开可切换口令" : "输入口令直接进运营页"}</span>
        </button>
        )}
        <button type="button" className="settings-hub-card" onClick={() => setActivePanel("sound")}>
          <strong>音效</strong>
          <span>{soundOn ? "已开启 · 点按钮有轻反馈" : "当前已关闭"}</span>
        </button>
        {user?.role === "teacher" && (
          <button type="button" className="settings-hub-card" onClick={() => nav("/teacher")}>
            <strong>教师入口</strong>
            <span>看班级名单、讲评清单、分析学生作答</span>
          </button>
        )}
      </div>

      {syncVisible && activePanel === "sync" && (
        <Modal title="提交给老师" onClose={closePanel} width={600}>
        <>
          <div className="sync-submit-title-row">
            <div className="side-title">提交给老师</div>
            <div className="sync-lock-control">
              <button
                type="button"
                className={`sync-lock-button${syncLocked ? " is-locked" : ""}`}
                aria-label={syncLocked ? "解锁编辑" : "锁定填写内容"}
                aria-pressed={syncLocked}
                title={syncLocked ? "解锁编辑" : "锁定填写内容"}
                onClick={toggleSyncLock}
              >
                {syncLocked ? "🔒" : "🔓"}
              </button>
              <span className="sync-lock-label">保存填写</span>
            </div>
          </div>
          <p className="sm" style={{ margin: "8px 0 0", color: "var(--ink-2)" }}>
            两个都问老师要，老师用的和你是同一套。网址已经内置，不用管。
          </p>
          <div className="sync-submit-card" style={{ marginTop: 12 }}>
            <div className="sync-submit-fields">
              <label className="sync-field sync-class-field">
                <span>班级码</span>
                <input
                  className="input"
                  placeholder="DEMO99"
                  value={syncClassCode}
                  readOnly={syncLocked}
                  onChange={(e) => updateSyncField("classCode", e.target.value)}
                />
              </label>
              <label className="sync-field">
                <span>口令</span>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder="老师给的口令"
                  value={syncSecret}
                  readOnly={syncLocked}
                  onChange={(e) => updateSyncField("secret", e.target.value)}
                />
              </label>
              <button type="button" className="btn" onClick={saveSync} disabled={syncSaving}>
                {syncSaving ? "验证中…" : "保存"}
              </button>
              <div style={{
                gridColumn: "1 / -1",
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                gap: "var(--s3)",
              }}>
                <label className="sync-field">
                  <span>学号</span>
                  <input
                    className="input"
                    autoComplete="off"
                    value={syncStudentNo}
                    readOnly={syncLocked}
                    onChange={(e) => updateSyncField("studentNo", e.target.value)}
                  />
                </label>
                <label className="sync-field">
                  <span>姓名</span>
                  <input
                    className="input"
                    autoComplete="off"
                    placeholder="真实姓名"
                    value={syncRealName}
                    readOnly={syncLocked}
                    onChange={(e) => updateSyncField("realName", e.target.value)}
                  />
                </label>
              </div>
            </div>
            <div className="sync-submit-actions">
              <button
                type="button"
                className="btn"
                onClick={pasteTeacherCredential}
                disabled={syncPasteBusy}
              >
                {syncPasteBusy ? "正在读取…" : "粘贴老师发的班级码和口令"}
              </button>
              <button type="button" className="btn btn-primary" onClick={submitSync}
                disabled={syncSubmitting || syncCooldown}>
                {syncSubmitting ? "正在提交…" : "一键提交我的学习记录"}
              </button>
              <span className="dim xs">
                {syncTime
                  ? `上次提交：${syncTime} · 成功 ${syncLast.accepted || 0} 条`
                  : "还没提交过"}
              </span>
            </div>
            {syncError && (
              <div className="notice sync-submit-error" role="alert">
                <span>{syncError}</span>
                <button type="button" className="btn btn-sm" onClick={submitSync}
                  disabled={syncSubmitting || syncCooldown}>
                  重试
                </button>
              </div>
            )}
          </div>

          <div className="rule" style={{ margin: "24px 0" }} />
          <div className="side-title">题库更新</div>
          {!user && (
            <div className="dim sm" style={{ marginTop: 8 }}>
              先登录才能查看题库更新
            </div>
          )}
          {user && (
            <>
              <div className="sm" style={{ marginTop: 8 }}>
                {qbankStatusLoading
                  ? "本班题库：正在读取…"
                  : qbankStatus?.class_code
                    ? `本班题库：第 ${Number(qbankStatus?.applied_seq) || 0} 版`
                    : "本班题库：未加入班级"}
              </div>
              <div className="sm" style={{ marginTop: 4 }}>
                {qbankStatusLoading
                  ? "公共题库：正在读取…"
                  : `公共题库：第 ${Number(qbankStatus?.applied_global_seq) || 0} 版`}
              </div>
              <button
                type="button"
                className="btn"
                style={{ marginTop: 12 }}
                onClick={checkQbankUpdates}
                disabled={qbankChecking}
              >
                {qbankChecking ? "正在检查…" : "检查更新"}
              </button>
              {qbankUpdateTime && (
                <div className="dim xs" style={{ marginTop: 8 }}>
                  上次更新：{qbankUpdateTime}
                </div>
              )}
            </>
          )}

          {syncPasteOpen && (
            <Modal title="粘贴老师发的班级码和口令" onClose={() => setSyncPasteOpen(false)} width={520}>
              <p className="sm dim" style={{ marginTop: 0 }}>
                浏览器没有允许直接读取剪贴板。把老师发来的内容粘贴到这里，会自动填入班级码和口令。
              </p>
              <textarea
                className="textarea"
                rows={6}
                autoFocus
                value={syncPasteText}
                onChange={(e) => setSyncPasteText(e.target.value)}
                placeholder={"班级码 DEMO99 口令 WUB5N"}
              />
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
                <button type="button" className="btn btn-quiet" onClick={() => setSyncPasteOpen(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={applyPastedCredential}
                  disabled={!syncPasteText.trim()}
                >
                  填入班级码和口令
                </button>
              </div>
            </Modal>
          )}
          {qbankSwitchConfirm && (
            <Modal title="换班后更新题库" onClose={() => setQbankSwitchConfirm(false)} width={460}>
              <p className="sm" style={{ marginTop: 0, color: "var(--ink-2)" }}>
                你换了班级，本机的题库会先还原成标准版，再换成新班级老师的版本。继续吗？
              </p>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 18 }}>
                <button type="button" className="btn btn-quiet" onClick={() => setQbankSwitchConfirm(false)}>
                  取消
                </button>
                <button type="button" className="btn btn-primary" onClick={confirmQbankSwitch}>
                  继续更新
                </button>
              </div>
            </Modal>
          )}
          <div className="rule" style={{ margin: "32px 0" }} />
        </>

        </Modal>
      )}
      {activePanel === "ai" && (
        <Modal title="AI 用的 Key" onClose={closePanel} width={600}>
      <div className="ai-scope">
        <div className="ai-scope-item">
          <strong>用来讲解</strong>
          <span>讲单道题的解法、易错点和怎么讲给学生。</span>
        </div>
        {user?.role === "teacher" && (
          <>
            <div className="ai-scope-item">
              <strong>用来分析学生作答</strong>
              <span>对这个班的错题做共性分析、给出讲评建议，还能继续追问。</span>
            </div>
            <div className="ai-scope-item">
              <strong>用来高效导入题库</strong>
              <span>导入整卷时，自动给每道题标知识点、给难度建议、补写解析，并把没写规范的公式改成能正常显示的样子。填了 Key 这一整套才可用，没填只能手工逐题标。</span>
            </div>
          </>
        )}
      </div>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="k">API Key</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            id="k" className="input" type={show ? "text" : "password"}
            placeholder={saved.key ? `已保存 ${maskKey(saved.key)}　要换就重新输入` : "sk-…"}
            value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off"
          />
          <button type="button" className="btn" onClick={() => setShow(!show)}>{show ? "隐藏" : "显示"}</button>
        </div>
        <div className="dim xs">只存在这台设备，不上传；请求时只在请求头里过一手，服务器不落库、不写日志。</div>
      </div>
      <div className="field">
        <label htmlFor="b">接口地址（选填）</label>
        <input id="b" className="input" placeholder="https://api.deepseek.com" value={base} onChange={(e) => setBase(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="m">模型名（选填）</label>
        <input id="m" className="input" placeholder="deepseek-chat" value={model} onChange={(e) => setModel(e.target.value)} />
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary" onClick={save}>保存</button>
        <button type="button" className="btn" onClick={test} disabled={testing || !key.trim()}>
          {testing ? "正在连…" : "测试连接"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => setConfirmClearKey(true)}>
          清除 Key
        </button>
        {testMsg && (
          <span className="sm" style={{ color: testMsg.ok ? "var(--ok)" : "var(--bad)", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <i style={{ width: 6, height: 6, borderRadius: "50%", background: testMsg.ok ? "var(--ok)" : "var(--bad)", display: "inline-block" }} />
            {testMsg.text}
          </span>
        )}
      </div>

      {confirmClearKey && (
        <Modal title="清除已保存的 Key？" onClose={() => setConfirmClearKey(false)} width={460}>
          <p className="sm" style={{ marginTop: 0, color: "var(--ink-2)" }}>
            清掉这台设备上保存的 Key 后，AI 讲解要重新填。
          </p>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
            <button type="button" className="btn btn-quiet" onClick={() => setConfirmClearKey(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-bad"
              onClick={() => {
                setKey("");
                setBase("");
                setModel("");
                clearLlm();
                setConfirmClearKey(false);
                toast("已清除 Key");
              }}
            >
              确认清除
            </button>
          </div>
        </Modal>
      )}

        </Modal>
      )}
      {activePanel === "admin" && (
        <Modal title="管理员口令" onClose={closePanel} width={520}>
      <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
        <input className="input" type="password" placeholder="口令"
          autoComplete="new-password"
          value={admin} onChange={(e) => setAdmin(e.target.value)} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <button type="button" className="btn" onClick={saveAdmin} disabled={adminBusy}
            style={{ width: "100%", justifyContent: "center" }}>
            {adminBusy ? "校验中…" : "验证并进入运营页"}
          </button>
          <button type="button" className="btn btn-quiet"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={() => { setAdmin(""); setAdminToken(""); toast("已退出管理员模式"); }}>
            退出管理员模式
          </button>
        </div>
      </div>

        </Modal>
      )}
      {activePanel === "sound" && (
        <Modal title="音效" onClose={closePanel} width={520}>
      <div className="sound-setting">
        <span className="sound-setting-icon" aria-hidden="true">{soundOn ? "🔊" : "🔇"}</span>
        <span className="sound-setting-copy">
          <strong>界面点击音效 · {soundOn ? "已开启" : "已关闭"}</strong>
          <span className="dim xs">用于按钮、筛选和题目卡片的轻量反馈，只在这台设备保存。</span>
        </span>
        <button
          type="button"
          className={`sound-switch ${soundOn ? "on" : ""}`}
          data-sound="toggle"
          onClick={toggleSound}
          aria-pressed={soundOn}
        >
          {soundOn ? "关闭" : "开启"}
        </button>
      </div>
      <div className="sound-level-setting">
        <span className="sound-level-label">音量</span>
        <div className="sound-level-options" role="group" aria-label="音效音量">
          {[
            ["low", "轻"],
            ["normal", "常规"],
          ].map(([level, label]) => (
            <button
              key={level}
              type="button"
              className={`chip ${soundLevel === level ? "on" : ""}`}
              data-sound="toggle"
              aria-pressed={soundLevel === level}
              onClick={() => setLevel(level)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

        </Modal>
      )}
      {user?.role === "student" && activePanel === "mybank" && (
        <MyBankPanel
          onClose={closePanel}
          onChanged={() => {}}
        />
      )}

      <div className="rule" style={{ margin: "40px 0" }} />

      <div className="side-title" style={{ display: "flex", alignItems: "center" }}>
        掌握度会随时间衰减
        <Hint label="掌握度衰减说明" text="按艾宾浩斯遗忘曲线折算：隔 t 天不练，掌握度剩 exp(−t/S)，其中 S = 半衰期 ÷ ln2。天数越小忘得越快；默认 10 天，可按自己的复习节奏改，改完立刻按新参数重算。" />
      </div>
      {!user && <div className="dim sm" style={{ marginTop: 8 }}>登录后可以设置自己的掌握度半衰期。</div>}
      {user && (
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="half-life">半衰期（天）</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input
              id="half-life" className="input" type="number" min="1" max="365" step="1"
              style={{ maxWidth: 180 }}
              value={halfLifeDays} onChange={(e) => setHalfLifeDays(e.target.value)}
            />
            <button type="button" className="btn btn-primary" onClick={saveHalfLife}
              disabled={halfLifeBusy}>
              {halfLifeBusy ? "保存中…" : "保存"}
            </button>
          </div>
          
        </div>
      )}

      <div className="rule" style={{ margin: "40px 0" }} />



      {showHiddenInline && (
        <>
          <div className="side-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            我折叠的题
            <span className="dim xs">共 {hiddenList.length} 道 · 点右边恢复</span>
          </div>
          {hiddenLoading && <div className="loading" style={{ marginTop: 8 }}>正在读取折叠列表…</div>}
          {!hiddenLoading && hiddenError && (
            <div className="notice" style={{ marginTop: 8, borderLeftColor: "var(--bad)" }}>
              {hiddenError}
              <button
                type="button" className="btn btn-sm" style={{ marginLeft: 10 }}
                onClick={() => { setHiddenError(""); setHiddenTick((n) => n + 1); }}
              >
                重试
              </button>
            </div>
          )}
          {!hiddenLoading && !hiddenError && hiddenList.length === 0 && (
            <div className="dim sm" style={{ marginTop: 8 }}>还没有折叠的题。在题库点题卡上的「折叠」就会出现在这里。</div>
          )}
          {!hiddenLoading && !hiddenError && hiddenList.map((item) => (
            <div
              key={item.id}
              style={{
                display: "flex", alignItems: "center", gap: 12,
                padding: "10px 0", borderBottom: "1px solid var(--line)",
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
          <div className="rule" style={{ margin: "32px 0" }} />
        </>
      )}

      <div className="side-title">本机数据</div>
      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-bad" onClick={() => setConfirmClear(true)}>清空本机数据</button>
        {user && <button type="button" className="btn" onClick={doLogout}>退出登录</button>}
        <Link className="btn btn-quiet" to="/about">免责声明</Link>
      </div>
      <div className="dim xs" style={{ marginTop: 8 }}>
        清空的是这台设备上的 Key、登录态和练习单；服务器上的作答记录不动（需要删除请按关于页第 4 条申请）。
      </div>

      {confirmClear && (
        <Modal title="确定清空本机数据？" onClose={() => setConfirmClear(false)}>
          <p className="sm muted" style={{ marginTop: 0 }}>
            会清掉：登录态、API Key、管理员口令、当前练习单。清完回首页，需要重新登录。
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button type="button" className="btn btn-bad" onClick={() => {
              clearAllLocal(); setConfirmClear(false); window.location.href = "/";
            }}>确认清空</button>
            <button type="button" className="btn" onClick={() => setConfirmClear(false)}>取消</button>
          </div>
        </Modal>
      )}
      <div style={{ display: "none" }}>{getUser() && ""}</div>
    </div>
  );
}
