// 本机状态：登录态、Key、练习单。只在这里碰 localStorage。

const USER_KEY = "gs_user";
const LLM_KEY = "gs_llm";
const AI_WEB_KEY = "gs_ai_web";
const AI_THINKING_KEYS = {
  home: "gs_ai_thinking_home",
  practice: "gs_ai_thinking_practice",
  review: "gs_ai_thinking_review",
};
const ADMIN_KEY = "gs_admin";
const SET_KEY = "gs_practice";
const SYNC_SETTINGS_KEY = "gs_sync_settings";
const SYNC_DEVICE_KEY = "gs_sync_device_uuid";
const SYNC_LAST_KEY = "gs_sync_last_result";
const CLOUD_BOARD_KEY = "gs_cloud_board";
const CLOUD_SYNC_LAST_KEY = "gs_cloud_sync_last";
const TEACHER_CLOUD_BASE_KEY = "gs_teacher_cloud_base";

// 隐私模式 / 配额满时，localStorage 会抛异常：用内存兜住"本次会话可用"
const mem = new Map();

function read(key, fallback) {
  if (mem.has(key)) return mem.get(key);
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) {
    return fallback;
  }
}

function write(key, value) {
  if (value === null || value === undefined) mem.delete(key);
  else mem.set(key, value);
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    /* 落不了盘也还在内存里，本会话继续可用 */
  }
}

export const getUser = () => {
  const user = read(USER_KEY, null);
  if (user?.auth_source === "teacher_cloud") {
    const expiresAt = Date.parse(user.auth_expires_at || "");
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      write(USER_KEY, null);
      return null;
    }
  }
  return user;
};
export const setUser = (u) => write(USER_KEY, u);
export const clearUser = () => {
  write(USER_KEY, null);
  notifyClientState();
};

export const getTeacherCloudBaseSetting = () => read(TEACHER_CLOUD_BASE_KEY, "");
export const setTeacherCloudBaseSetting = (base) => write(TEACHER_CLOUD_BASE_KEY, String(base || "").trim());

export const getLlm = () => read(LLM_KEY, { key: "", base: "", model: "" });
export const setLlm = (v) => write(LLM_KEY, v);
export const clearLlm = () => write(LLM_KEY, null);
export const getAiWeb = () => Boolean(read(AI_WEB_KEY, false));
export const setAiWeb = (value) => write(AI_WEB_KEY, Boolean(value));
export const getAiThinking = (panel) => Boolean(
  read(AI_THINKING_KEYS[panel] || AI_THINKING_KEYS.home, false),
);
export const setAiThinking = (panel, value) => write(
  AI_THINKING_KEYS[panel] || AI_THINKING_KEYS.home,
  Boolean(value),
);

function notifyAdmin() {
  try { window.dispatchEvent(new Event("gs-admin-change")); } catch (e) { /* 忽略 */ }
}

// 管理员口令只在本次会话有效：存在 sessionStorage，关掉窗口/标签就要重新输。
// 老版本曾把它写进 localStorage，这里顺手清掉，避免旧口令一直生效。
try { localStorage.removeItem(ADMIN_KEY); } catch (e) { /* 忽略 */ }

function readSession(key, fallback) {
  if (mem.has(key)) return mem.get(key);
  try {
    const v = sessionStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) {
    return fallback;
  }
}

const PREV_PATH_KEY = "gs_prev_path";
const CUR_PATH_KEY = "gs_cur_path";

/**
 * 记住「上一个站内页面」。
 * 目的：从教师入口、登录页这类地方出来时，把人送回他本来待的地方，
 * 而不是一律扔回题库——那不符合使用习惯。
 */
export function trackPath(pathname) {
  const current = String(pathname || "");
  if (!current) return;
  const previous = sessionStorage.getItem(CUR_PATH_KEY) || "";
  if (previous && previous !== current) {
    sessionStorage.setItem(PREV_PATH_KEY, previous);
  }
  sessionStorage.setItem(CUR_PATH_KEY, current);
}

/** 取上一个站内页面；跳过 exclude 前缀（比如退出教师入口时不该再回 /teacher）。 */
export function prevPath(fallback = "/", exclude = []) {
  const prev = sessionStorage.getItem(PREV_PATH_KEY) || "";
  const skip = Array.isArray(exclude) ? exclude : [exclude];
  if (!prev || skip.some((prefix) => prefix && prev.startsWith(prefix))) return fallback;
  return prev;
}

function writeSession(key, value) {
  const empty = value === null || value === undefined || value === "";
  if (empty) mem.delete(key);
  else mem.set(key, value);
  try {
    if (empty) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    /* 落不了盘也还在内存里，本会话继续可用 */
  }
}

export function subscribeAdmin(fn) {
  try {
    window.addEventListener("gs-admin-change", fn);
    return () => window.removeEventListener("gs-admin-change", fn);
  } catch (e) {
    return () => {};
  }
}

export const getAdminToken = () => readSession(ADMIN_KEY, "");
export const setAdminToken = (t) => { writeSession(ADMIN_KEY, t); notifyAdmin(); };
export const clearAdminToken = () => { writeSession(ADMIN_KEY, ""); notifyAdmin(); };

export const maskKey = (k) => (!k ? "" : k.length > 7 ? `${k.slice(0, 4)}••••${k.slice(-2)}` : "••••");

// 练习单：一串题目 id + 当前下标 + 题数
export const getPractice = () => read(SET_KEY, null);
export const setPractice = (v) => write(SET_KEY, v);
export const clearPractice = () => write(SET_KEY, null);

export const getSyncSettings = () => read(SYNC_SETTINGS_KEY, { address: "", classCode: "" });
function notifyClientState() {
  try { window.dispatchEvent(new Event("gs-client-state-change")); } catch (e) { /* 忽略 */ }
}

export const setSyncSettings = (v) => {
  write(SYNC_SETTINGS_KEY, v);
  notifyClientState();
};
export const getSyncLastResult = () => read(SYNC_LAST_KEY, null);
export const setSyncLastResult = (v) => write(SYNC_LAST_KEY, v);

export const getCloudBoardCreds = () => {
  const saved = read(CLOUD_BOARD_KEY, { base: "", classCode: "", secret: "" });
  return {
    base: typeof saved?.base === "string" ? saved.base : "",
    classCode: typeof saved?.classCode === "string" ? saved.classCode : "",
    // 兼容上一版本机缓存；界面和接口统一叫口令。
    secret: typeof saved?.secret === "string"
      ? saved.secret
      : (typeof saved?.adminSecret === "string" ? saved.adminSecret : ""),
  };
};
export const setCloudBoardCreds = (creds) => {
  const secret = String(creds?.secret || creds?.adminSecret || "");
  write(CLOUD_BOARD_KEY, {
    base: String(creds?.base || ""),
    classCode: String(creds?.classCode || ""),
    secret,
  });
  notifyClientState();
};
export const getCloudSyncLast = () => read(CLOUD_SYNC_LAST_KEY, null);
export const setCloudSyncLast = (result) => write(CLOUD_SYNC_LAST_KEY, {
  at: String(result?.at || ""),
  students: Number(result?.students || 0),
  classCode: String(result?.classCode || ""),
});

function fnv1a32(text, seed) {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function deviceFingerprint() {
  let timezone = "";
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch (e) {
    timezone = "";
  }
  const nav = typeof navigator === "undefined" ? {} : navigator;
  const view = typeof screen === "undefined" ? {} : screen;
  const source = [
    nav.userAgent || "",
    nav.platform || "",
    view.width || "",
    view.height || "",
    timezone,
    nav.language || "",
    nav.hardwareConcurrency || "",
  ].join("|");
  const parts = [
    fnv1a32(source, 0x811c9dc5),
    fnv1a32(`a|${source}`, 0xcb9f3b17),
    fnv1a32(`b|${source}`, 0x6a09e667),
    fnv1a32(`c|${source}`, 0xbb67ae85),
  ];
  return `fp-${parts.map((part) => part.toString(16).padStart(8, "0")).join("")}`;
}

function randomDeviceUuid() {
  try {
    const value = window.crypto?.randomUUID?.();
    if (value) return value;
  } catch (e) {
    /* 继续用 getRandomValues */
  }
  const bytes = new Uint8Array(16);
  try {
    window.crypto.getRandomValues(bytes);
  } catch (e) {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function persistSyncDeviceUuid(value) {
  mem.set(SYNC_DEVICE_KEY, value);
  try {
    localStorage.setItem(SYNC_DEVICE_KEY, JSON.stringify(value));
    return true;
  } catch (e) {
    return false;
  }
}

export function getSyncDeviceUuid() {
  const saved = read(SYNC_DEVICE_KEY, "");
  if (saved) return saved;
  const fingerprint = deviceFingerprint();
  if (persistSyncDeviceUuid(fingerprint)) return fingerprint;

  // localStorage 完全不可用时保持旧行为，仅在当前内存会话里使用随机值。
  const fallback = randomDeviceUuid();
  persistSyncDeviceUuid(fallback);
  return fallback;
}

export function clearAllLocal() {
  [USER_KEY, LLM_KEY, ADMIN_KEY, SET_KEY, CLOUD_BOARD_KEY, CLOUD_SYNC_LAST_KEY].forEach((k) => {
    mem.delete(k);
    try { localStorage.removeItem(k); } catch (e) { /* 忽略 */ }
    try { sessionStorage.removeItem(k); } catch (e) { /* 忽略 */ }
  });
}

const QBANK_LAST_SUBMIT_KEY = "gs_qbank_last_submit_attempt_id";
const QBANK_PROMPTED_SETS_KEY = "gs_qbank_prompted_sets";
const QBANK_LAST_UPDATE_KEY = "gs_qbank_last_update_at";
const QBANK_REPORTED_COUNT_KEY = "gs_qbank_reported_count";
const QBANK_PROMPTED_LIMIT = 50;

function readRawLocal(key) {
  if (mem.has(key)) return String(mem.get(key) ?? "");
  try {
    return String(localStorage.getItem(key) ?? "");
  } catch (e) {
    return "";
  }
}

function rawText(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (text.startsWith("\"") && text.endsWith("\"")) {
    try {
      return String(JSON.parse(text));
    } catch (e) {
      return text.slice(1, -1);
    }
  }
  return text;
}

export function getStudentQbankSettings() {
  const saved = read(SYNC_SETTINGS_KEY, { address: "", classCode: "" });
  const classCode = String(saved?.classCode || "").trim().toUpperCase();
  const secret = rawText(saved?.secret || readRawLocal("gaoshu.syncSecret"));
  const studentNo = rawText(saved?.studentNo || readRawLocal("gaoshu.syncStudentNo"));
  const realName = rawText(saved?.realName || readRawLocal("gaoshu.syncRealName"));
  const personal = saved?.personal === true || readRawLocal("gaoshu.syncPersonal") === "1";
  return {
    address: String(saved?.address || "").trim(),
    classCode,
    secret,
    studentNo,
    realName,
    personal,
    configured: Boolean((classCode && secret) || personal),
  };
}

export function getSyncBackupSettings() {
  const settings = getStudentQbankSettings();
  return {
    address: settings.address,
    classCode: settings.classCode,
    secret: settings.secret,
    studentNo: settings.studentNo,
    realName: settings.realName,
    personal: settings.personal,
    deviceUuid: getSyncDeviceUuid(),
  };
}

export function setStudentQbankPersonal(on) {
  const value = on ? "1" : "";
  mem.set("gaoshu.syncPersonal", value);
  try {
    localStorage.setItem("gaoshu.syncPersonal", value);
    notifyClientState();
    return true;
  } catch (e) {
    return false;
  }
}

export function getQbankLastSubmitAttemptId() {
  const value = Number(read(QBANK_LAST_SUBMIT_KEY, 0));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function setQbankLastSubmitAttemptId(value) {
  const next = Number(value) || 0;
  write(QBANK_LAST_SUBMIT_KEY, Math.max(0, next));
}

export function getQbankPromptedSets() {
  const value = read(QBANK_PROMPTED_SETS_KEY, []);
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item || ""))
    .filter(Boolean)
    .slice(-QBANK_PROMPTED_LIMIT);
}

export function hasQbankPromptedSet(id) {
  return getQbankPromptedSets().includes(String(id || ""));
}

export function addQbankPromptedSet(id) {
  const key = String(id || "").trim();
  if (!key) return;
  const current = getQbankPromptedSets().filter((item) => item !== key);
  write(QBANK_PROMPTED_SETS_KEY, [...current, key].slice(-QBANK_PROMPTED_LIMIT));
}

export function getQbankReportedCount() {
  const value = Number(read(QBANK_REPORTED_COUNT_KEY, 0));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function setQbankReportedCount(value) {
  const number = Number(value) || 0;
  write(QBANK_REPORTED_COUNT_KEY, number > 0 ? Math.floor(number) : 0);
}

export function getQbankLastUpdateAt() {
  return rawText(readRawLocal(QBANK_LAST_UPDATE_KEY));
}

export function setQbankLastUpdateAt(value) {
  const text = String(value || "").trim();
  if (!text) {
    mem.delete(QBANK_LAST_UPDATE_KEY);
    try { localStorage.removeItem(QBANK_LAST_UPDATE_KEY); } catch (e) { /* 忽略 */ }
    return;
  }
  mem.set(QBANK_LAST_UPDATE_KEY, text);
  try {
    localStorage.setItem(QBANK_LAST_UPDATE_KEY, JSON.stringify(text));
  } catch (e) {
    /* 隐私模式下保留在当前会话 */
  }
}
