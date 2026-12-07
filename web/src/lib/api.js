// 所有 HTTP 调用集中在这里，组件不许直接 fetch
import { clearUser, getAdminToken, getUser } from "./store.js";

const JSON_HEADERS = { "Content-Type": "application/json" };
const AUTH_EXPIRED_MESSAGE = "登录已失效，请重新登录";
let logoutInProgress = false;

const encodeToken = (token) => {
  const value = String(token ?? "");
  return /[^\x20-\x7E]/.test(value) ? encodeURIComponent(value) : value;
};

// 当前登录用户的 token（老师用）。admin 类接口会自动带上它，
// 后端据此允许"老师本人"进导入/审批，而全局操作仍只认管理员口令。
let currentAuthToken = "";
export const setCurrentAuthToken = (value) => {
  currentAuthToken = value ? String(value) : "";
};

const adminTokenHeaders = (token) => {
  const value = encodeToken(token);
  const headers = value ? { "X-Admin-Token": value } : {};
  if (currentAuthToken) headers.Authorization = `Bearer ${currentAuthToken}`;
  return headers;
};

export const setLoggingOut = (value) => { logoutInProgress = !!value; };

function fieldName(location) {
  if (!Array.isArray(location)) return "";
  return String(location.filter((part) => part !== "body" && part !== "query").at(-1) || "");
}

export function formatApiDetail(detail, fallback = "请求失败") {
  if (typeof detail === "string" && detail.trim()) return detail.trim();
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => {
      if (typeof item === "string") return item;
      if (!item || typeof item !== "object") return "请求参数不合法";
      const field = fieldName(item.loc);
      if (item.type === "missing") return `缺少字段${field ? ` ${field}` : ""}`;
      if (field) return `字段 ${field} 不合法`;
      return "请求参数不合法";
    });
    return [...new Set(messages)].join("；") || fallback;
  }
  if (detail && typeof detail === "object") {
    if (typeof detail.message === "string" && detail.message.trim()) {
      return detail.message.trim();
    }
    const field = fieldName(detail.loc);
    if (detail.type === "missing") return `缺少字段${field ? ` ${field}` : ""}`;
    if (field) return `字段 ${field} 不合法`;
  }
  return fallback;
}

function apiError(data, status) {
  return formatApiDetail(data?.detail, `请求失败（${status}）`);
}

function attachApiDetail(err, data) {
  if (data?.detail && typeof data.detail === "object" && !Array.isArray(data.detail)) {
    err.payload = data.detail;
    if (data.detail.code) err.code = String(data.detail.code);
    if (data.detail.pages != null) err.pages = Number(data.detail.pages);
  }
  return err;
}

function authHeader() {
  const u = getUser();
  return u && u.token ? { Authorization: `Bearer ${u.token}` } : {};
}

function authExpiredError() {
  clearUser();
  if (logoutInProgress) {
    const err = new Error(AUTH_EXPIRED_MESSAGE);
    err.code = "logout";
    err.status = 401;
    return err;
  }
  try {
    window.dispatchEvent(new Event("gs-auth-expired"));
  } catch (e) { /* 非浏览器环境只抛错 */ }
  const err = new Error(AUTH_EXPIRED_MESSAGE);
  err.code = "auth_expired";
  err.status = 401;
  return err;
}

export const isAuthExpired = (err) => !!err && err.code === "auth_expired";

async function request(path, {
  method = "GET", params, body, headers = {}, blob = false, noAuth = false,
  form = false,
} = {}) {
  let url = path;
  if (params) {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") q.append(k, v);
    });
    const s = q.toString();
    if (s) url += (url.includes("?") ? "&" : "?") + s;
  }
  const opt = { method, headers: { ...headers } };
  // 所有请求自动带上自己的登录态（后端据此校验 user_id 只能操作本人档案）
  if (!noAuth) opt.headers = { ...authHeader(), ...opt.headers };
  // 本机接口自动带上管理员口令：开了管理员模式后，学生账号也能用教师/管理功能。
  // 只对相对路径生效 —— 打云端的绝对地址绝不带，避免口令外泄。
  if (path.startsWith("/") && !opt.headers["X-Admin-Token"]) {
    const mgr = getAdminToken();
    if (mgr) opt.headers["X-Admin-Token"] = encodeToken(mgr);
  }
  const sentAuth = !!opt.headers.Authorization;
  if (body !== undefined) {
    if (form) {
      opt.body = body;
    } else {
      opt.body = JSON.stringify(body);
      opt.headers = { ...JSON_HEADERS, ...opt.headers };
    }
  }
  let res;
  try {
    res = await fetch(url, opt);
  } catch (e) {
    throw new Error("连不上后端服务（是不是服务没起来？）");
  }
  if (!res.ok) {
    let msg = `请求失败（${res.status}）`;
    let errorData = null;
    try {
      errorData = await res.json();
      msg = apiError(errorData, res.status);
    } catch (e) { /* 忽略 */ }
    if (res.status === 401 && sentAuth) throw authExpiredError();
    const err = attachApiDetail(new Error(msg), errorData);
    err.status = res.status;
    throw err;
  }
  if (blob) return await res.blob();
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch (e) {
    return text;
  }
}

export const get = (path, params, headers) => request(path, { params, headers });
export const post = (path, body, headers) => request(path, { method: "POST", body, headers });
export const put = (path, body, headers) => request(path, { method: "PUT", body, headers });
export const patch = (path, body, headers) => request(path, { method: "PATCH", body, headers });
export const del = (path, headers) => request(path, { method: "DELETE", headers });
const postForm = (path, body, headers) =>
  request(path, { method: "POST", body, headers, form: true });

// Local single-user state backup.
const withoutCloudTeacherSession = (state) => (
  state?.user?.auth_source === "teacher_cloud" ? { ...state, user: null } : state
);
export const getClientState = () => get("/api/client_state")
  .then(withoutCloudTeacherSession);
export const saveClientState = (state) =>
  post("/api/client_state", withoutCloudTeacherSession(state));

// ------------------------------------------------------------------ 题库
export const topics = () => get("/api/topics");
export const questions = (params) => get("/api/questions", params);
export const question = (id, headers) => get(`/api/questions/${id}`, undefined, headers);
export const similarQuestions = (id, limit = 0) =>
  get(`/api/questions/${id}/similar`, { limit });
export const hideQuestion = (id, userId) => post(`/api/questions/${id}/hide`, { user_id: userId });
export const unhideQuestion = (id, userId) => post(`/api/questions/${id}/unhide`, { user_id: userId });
export const reportKp = (id, userId, note = "") => post(`/api/questions/${id}/report_kp`, { user_id: userId, note });
export const seedStatus = () => get("/api/seed/status");

// ------------------------------------------------------------------ 学习
export const submitAttempt = (data) => post("/api/attempts", data);
export const markViewed = (attemptId, userId) => post(`/api/attempts/${attemptId}/viewed`, { user_id: userId });
export const profile = (userId) => get("/api/profile", { user_id: userId });
export const leaderboard = (limit = 20, userId, opts = {}) => {
  const address = normalizeSyncAddress(opts.address || "");
  const path = address ? `${address}/api/leaderboard` : "/api/leaderboard";
  return get(path, {
    limit,
    user_id: userId,
    ...(opts.scope === "class" && opts.classCode
      ? { scope: "class", class_code: opts.classCode }
      : { scope: "global" }),
    device_uuid: opts.deviceUuid || "",
  });
};
export const myAttempts = () => get("/api/me/attempts");
export const qbankUploadAttempts = () => get("/api/qbank/upload_attempts");
export const qbankAutoUploadStatus = () => get("/api/qbank/auto_upload_status");
export const markQbankAutoUploadManual = (count) =>
  post("/api/qbank/auto_upload_manual", { count: Number(count) || 0 });
export const wrongbook = (userId, page = 1, size = 20) =>
  get("/api/wrongbook", { user_id: userId, page, size });
export const dismissWrongbook = (qid, userId) =>
  request(`/api/wrongbook/${qid}`, { method: "DELETE", params: { user_id: userId } });
export const dismissWrongbookBatch = (ids, userId) =>
  post("/api/wrongbook/dismiss", { user_id: userId, ids });
export const favorites = (userId, page = 1, size = 20) =>
  get("/api/favorites", { user_id: userId, page, size });
export const addFavorite = (qid, userId) =>
  post(`/api/favorites/${qid}`, { user_id: userId });
export const addFavoritesBatch = (ids, userId) =>
  post("/api/favorites/add", { user_id: userId, ids });
export const removeFavorite = (qid, userId) =>
  request(`/api/favorites/${qid}`, { method: "DELETE", params: { user_id: userId } });
export const removeFavoritesBatch = (ids, userId) =>
  post("/api/favorites/remove", { user_id: userId, ids });
export const recommend = (userId, n, opts = {}) =>
  get("/api/recommend", {
    user_id: userId, n,
    types: (opts.types || []).join(","),
    levels: (opts.levels || []).join(","),
    source_kw: opts.sourceKw || "",
    order: opts.order || "",
  });
export const savePracticeReasons = (userId, items) =>
  post("/api/practice/reasons", { user_id: userId, items });
export const diagnostic = (userId) => get("/api/diagnostic", { user_id: userId });
export const submitDiagnostic = (userId, answers) =>
  post("/api/diagnostic/submit", { user_id: userId, answers });
export const exportPdf = (payload) => request("/api/export/pdf", { method: "POST", body: payload, blob: true });

// ------------------------------------------------------------------ AI
const aiHeaders = (key, base, model) => {
  const h = {};
  if (key) h["X-LLM-Key"] = key;
  if (base) h["X-LLM-Base"] = base;
  if (model) h["X-LLM-Model"] = model;
  return h;
};
const teacherAiHeaders = (token, key, base, model) => ({
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
  ...aiHeaders(key, base, model),
});
export const aiExplain = (qid, level, key, base, model, web = false, thinking = false) =>
  post(
    "/api/ai/explain",
    { question_id: qid, hint_level: level, web, thinking },
    aiHeaders(key, base, model),
  );
export const aiFollowup = (
  qid, history, question, key, base, model, web = false, thinking = false,
) =>
  post(
    "/api/ai/followup",
    { question_id: qid, history, question, web, thinking },
    aiHeaders(key, base, model),
  );
export const aiRecommend = (candidates, summary, want, key, base, model,
                            mode = "profile", plan = "", request = "") =>
  post("/api/ai/recommend", { candidates, profile_summary: summary, want, mode, plan, request },
       aiHeaders(key, base, model));
export const aiMultiSolution = (
  questionId, count, key, base, model, web = false, thinking = false,
) =>
  post(
    "/api/ai/multi_solution",
    { question_id: questionId, count, web, thinking },
    aiHeaders(key, base, model),
  );
export const aiSaveMultiSolution = (questionId, solutions, headers) =>
  post("/api/ai/save_multi_solution", { question_id: questionId, solutions }, headers);
export const aiProfileText = (userId, key, base, model) =>
  post("/api/ai/profile_text", { user_id: userId }, aiHeaders(key, base, model));
export const aiPing = (key, base, model) =>
  post("/api/ai/ping", {}, aiHeaders(key, base, model));   // Key 只走请求头
export const aiThinkingCapability = (key, base, model) =>
  post("/api/ai/thinking_capability", {}, aiHeaders(key, base, model));
export const aiChat = (
  messages, key, base, model, prompt = "", web = false, thinking = false,
) =>
  post("/api/ai/chat", { messages, prompt, web, thinking }, aiHeaders(key, base, model));
export const aiExtractDocument = (file) => {
  const form = new FormData();
  form.append("file", file, file.name);
  return postForm("/api/ai/extract_document", form);
};
export const aiReviewAnalysis = (
  classCode, force, key, base, model, web = false, thinking = false,
) =>
  post(
    "/api/ai/review_analysis",
    { class_code: classCode, force: force ? 1 : 0, web, thinking },
    aiHeaders(key, base, model),
  );
export const aiReviewQuestion = (
  classCode, qid, force, key, base, model, token, web = false, thinking = false,
) =>
  post(
    "/api/ai/review_question",
    { class_code: classCode, qid, force: force ? 1 : 0, web, thinking },
    teacherAiHeaders(token, key, base, model),
  );
export const aiReviewFollowup = (
  classCode, question, history, analysis, key, base, model, token, web = false,
  thinking = false,
) =>
  post(
    "/api/ai/review_followup",
    { class_code: classCode, question, history, analysis, web, thinking },
    teacherAiHeaders(token, key, base, model),
  );

// ------------------------------------------------------------------ 账号
export const register = (nickname, password, classCode) =>
  request("/api/auth/register", {
    method: "POST", body: { nickname, password, class_code: classCode || null }, noAuth: true,
  });
export const login = (nickname, password) =>
  request("/api/auth/login", { method: "POST", body: { nickname, password }, noAuth: true });
export const logout = () => post("/api/auth/logout", {});
export const me = (token) => get("/api/auth/me", null, { Authorization: `Bearer ${token}` });
export const teacherClasses = (token) => get("/api/teacher/classes", null, { Authorization: `Bearer ${token}` });
export const createClass = (name, token) =>
  post("/api/teacher/classes", { name }, { Authorization: `Bearer ${token}` });
export const teacherClassImpact = (code, token) =>
  get(`/api/teacher/classes/${encodeURIComponent(code)}/impact`, null, {
    Authorization: `Bearer ${token}`,
  });
export const deleteTeacherClass = (code, token) =>
  del(`/api/teacher/classes/${encodeURIComponent(code)}`, {
    Authorization: `Bearer ${token}`,
  });
export const teacherOverview = (code, token) =>
  get("/api/teacher/overview", { class_code: code }, { Authorization: `Bearer ${token}` });
export const teacherReview = (code, token) =>
  get("/api/teacher/review", { class_code: code }, { Authorization: `Bearer ${token}` });
export const teacherReviewArchive = (code, qids, token, reason = "") =>
  post(
    "/api/teacher/review/archive",
    { class_code: code, qids, reason },
    { Authorization: `Bearer ${token}` },
  );
export const teacherReviewUnarchive = (code, qids, token) =>
  post(
    "/api/teacher/review/unarchive",
    { class_code: code, qids },
    { Authorization: `Bearer ${token}` },
  );
export const teacherReviewArchived = (code, token) =>
  get(
    "/api/teacher/review/archived",
    { class_code: code },
    { Authorization: `Bearer ${token}` },
  );
export const teacherRoster = (code, token) =>
  get("/api/teacher/roster", { class_code: code }, { Authorization: `Bearer ${token}` });
export const teacherRosterParse = async (file, code, token, options = {}) => {
  const form = new FormData();
  form.append("file", file);
  form.append("class_code", code);
  if (Object.prototype.hasOwnProperty.call(options, "student_no_col")) {
    form.append("student_no_col", options.student_no_col || "");
  }
  if (Object.prototype.hasOwnProperty.call(options, "real_name_col")) {
    form.append("real_name_col", options.real_name_col || "");
  }
  if (Object.prototype.hasOwnProperty.call(options, "auto_generate_no")) {
    form.append("auto_generate_no", options.auto_generate_no ? "true" : "false");
  }
  if (Object.prototype.hasOwnProperty.call(options, "auto_no_prefix")) {
    form.append("auto_no_prefix", options.auto_no_prefix || "");
  }
  const headers = { Authorization: `Bearer ${token}` };
  let res;
  try {
    res = await fetch("/api/teacher/roster/parse", { method: "POST", body: form, headers });
  } catch (e) {
    throw new Error("连不上后端服务，请确认服务已启动");
  }
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { detail: text }; }
  if (!res.ok) {
    if (res.status === 401) throw authExpiredError();
    const err = new Error(apiError(data, res.status));
    err.status = res.status;
    throw err;
  }
  return data;
};
export const teacherRosterImport = (code, tokenFromParse, token, skippedLines = []) =>
  post("/api/teacher/roster/import", {
    class_code: code,
    token_from_parse: tokenFromParse,
    skipped_lines: skippedLines,
  }, { Authorization: `Bearer ${token}` });
export const teacherRosterTemplate = (token, format = "csv") =>
  request("/api/teacher/roster/template", {
    blob: true,
    params: { format },
    headers: { Authorization: `Bearer ${token}` },
  });
export const teacherRosterAdd = (code, studentNo, realName, token) =>
  post("/api/teacher/roster", {
    class_code: code,
    student_no: studentNo,
    real_name: realName,
  }, { Authorization: `Bearer ${token}` });
export const teacherRosterBulkDelete = (code, studentNos, token) =>
  post("/api/teacher/roster/bulk_delete", {
    class_code: code,
    student_nos: studentNos,
  }, { Authorization: `Bearer ${token}` });
export const teacherRosterUpdate = (oldStudentNo, code, studentNo, realName, token) =>
  request(`/api/teacher/roster/${encodeURIComponent(oldStudentNo)}`, {
    method: "PATCH",
    body: {
      class_code: code,
      student_no: studentNo,
      real_name: realName,
    },
    headers: { Authorization: `Bearer ${token}` },
  });
export const teacherRosterDelete = (studentNo, code, token) =>
  request(`/api/teacher/roster/${encodeURIComponent(studentNo)}`, {
    method: "DELETE",
    params: { class_code: code },
    headers: { Authorization: `Bearer ${token}` },
  });
export const cloudWarmup = () => post("/api/teacher/cloud_warmup", {});

export const teacherCloudSync = (payload, token) =>
  post("/api/teacher/cloud_sync", payload, {
    Authorization: `Bearer ${token}`,
  });
export const teacherCloudDelete = (payload, token) =>
  post("/api/teacher/cloud_delete", payload, {
    Authorization: `Bearer ${token}`,
  });
export const teacherCloudProbe = (payload, token) =>
  post("/api/teacher/cloud_probe", payload, {
    Authorization: `Bearer ${token}`,
  });
export const teacherCloudResetSecret = (payload, token) =>
  post("/api/teacher/cloud_reset_secret", payload, {
    Authorization: `Bearer ${token}`,
  });
export const getMasterySettings = () => get("/api/settings/mastery");
export const updateMasterySettings = (halfLifeDays) =>
  put("/api/settings/mastery", { half_life_days: halfLifeDays });

// ------------------------------------------------------------------ 跨设备提交
export const DEFAULT_SYNC_ADDRESS = "https://gaoshu-cloud.onrender.com";

export function normalizeSyncAddress(value) {
  let address = String(value || "").trim();
  if (!address) return "";
  if (!/^https?:\/\//i.test(address)) address = `http://${address}`;
  return address.replace(/\/+$/, "");
}

export function buildCloudBoardUrl(base, classCode, adminSecret, userId = 3) {
  const root = normalizeSyncAddress(base);
  const localOrigin = typeof window !== "undefined" ? window.location.origin : "";
  return `${root}/teacher?cc=${encodeURIComponent(String(classCode || ""))}`
    + `&pw=${encodeURIComponent(String(adminSecret || ""))}`
    + `&local=${encodeURIComponent(localOrigin)}`
    + `&uid=${encodeURIComponent(String(userId || 3))}`;
}

function syncEndpoint(address, path) {
  const base = normalizeSyncAddress(address);
  if (!base) throw new Error("先填写老师地址");
  try {
    return new URL(path, `${base}/`).toString();
  } catch (e) {
    throw new Error("老师地址格式不对，请填 http://老师电脑IP:8020");
  }
}

async function syncFetch(address, path, options = {}, timeout = 7000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(syncEndpoint(address, path), {
      ...options,
      signal: controller.signal,
      credentials: "omit",
    });
  } catch (e) {
    if (e?.name === "AbortError") {
      throw new Error("连接超时，请检查老师地址和局域网连接");
    }
    throw new Error("拒绝连接，请确认老师端服务已启动且在同一局域网");
  } finally {
    window.clearTimeout(timer);
  }
}

async function syncJson(response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch (e) {
    return { detail: text };
  }
}

export async function syncPing(address) {
  let pingData = null;
  try {
    const response = await syncFetch(address, "/api/sync/ping", { method: "GET" });
    pingData = await syncJson(response);
    if (response.ok && pingData?.ok === true && pingData?.app === "gaoshu") {
      return pingData;
    }
  } catch (e) {
    // 云端没有本地同步探针，继续尝试 /api/health。
  }

  try {
    const response = await syncFetch(address, "/api/health", { method: "GET" });
    const data = await syncJson(response);
    if (data?.db === "down") {
      throw new Error("云端还没连上，稍等一会儿再试（刚启动要等 30 秒左右）");
    }
    if (response.ok && data?.ok === true) return data;
  } catch (e) {
    if (e?.message === "云端还没连上，稍等一会儿再试（刚启动要等 30 秒左右）") {
      throw e;
    }
  }
  throw new Error("这个地址打不开，请核对老师给的网址");
}

export async function syncReceive(address, payload, secret) {
  const headers = { ...JSON_HEADERS };
  if (secret) headers["X-Class-Secret"] = secret;
  const response = await syncFetch(address, "/api/sync/receive", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  }, 30000);
  const data = await syncJson(response);
  if (!response.ok) {
    const err = new Error(apiError(data, response.status));
    err.status = response.status;
    throw err;
  }
  return data;
}

// ------------------------------------------------------------------ 运营
async function adminMultipart(path, file, token, llm = null, formFields = {}) {
  const form = new FormData();
  form.append("file", file);
  Object.entries(formFields).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") form.append(key, value);
  });
  const headers = {
    ...authHeader(),
    ...adminTokenHeaders(token),
    ...(llm ? aiHeaders(llm.key, llm.base, llm.model) : {}),
  };
  const res = await fetch(path, {
    method: "POST", body: form, headers,
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { detail: text }; }
  if (!res.ok) {
    if (res.status === 401 && headers.Authorization) throw authExpiredError();
    const err = attachApiDetail(new Error(apiError(data, res.status)), data);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function mybankMultipart(path, file, llm = null) {
  const form = new FormData();
  form.append("file", file);
  const headers = {
    ...authHeader(),
    ...(llm ? aiHeaders(llm.key, llm.base, llm.model) : {}),
  };
  const res = await fetch(path, { method: "POST", body: form, headers });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { detail: text }; }
  if (!res.ok) {
    if (res.status === 401 && headers.Authorization) throw authExpiredError();
    const err = attachApiDetail(new Error(apiError(data, res.status)), data);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const mybankQuestions = () => get("/api/mybank/questions");
export const mybankImportPreview = (file, llm = null) =>
  mybankMultipart("/api/mybank/import/preview", file, llm);
export const mybankImportCommit = (payload) =>
  post("/api/mybank/import/commit", payload);
export const mybankDelete = (qids) => post("/api/mybank/delete", { qids });
export const mybankUndoBatch = (batchId) =>
  post("/api/mybank/undo_batch", { batch_id: batchId });

export const adminImport = (file, token) => adminMultipart("/api/admin/import", file, token);
export const adminImportPreview = (file, token, llm = null) =>
  adminMultipart("/api/admin/import/preview", file, token, llm);
export const adminImportPreviewByToken = (previewToken, token) =>
  get(
    `/api/admin/import/preview/${encodeURIComponent(previewToken)}`,
    undefined,
    adminTokenHeaders(token),
  );
export const adminReloadImportPreview = (previewToken, token) =>
  post(
    `/api/admin/import/preview/${encodeURIComponent(previewToken)}/reload`,
    undefined,
    adminTokenHeaders(token),
  );
export const adminSaveImportPreview = (previewToken, payload, token) =>
  put(
    `/api/admin/import/preview/${encodeURIComponent(previewToken)}`,
    payload,
    adminTokenHeaders(token),
  );
export const adminImportPdfPreview = (file, token, llm = null) =>
  adminMultipart("/api/admin/import/pdf/preview", file, token, llm);
export const adminImportScanPreview = (file, token, llm = null, pages = "", limit = 10) =>
  adminMultipart("/api/admin/import/scan/preview", file, token, llm, { pages, limit });
export const adminImportScanStatus = (job, token) =>
  get("/api/admin/import/scan/status", { job }, adminTokenHeaders(token));
export const adminImportScanCancel = (job, token) =>
  request("/api/admin/import/scan/job", {
    method: "DELETE",
    params: { job },
    headers: adminTokenHeaders(token),
  });
export const adminAutolevel = (items, token, llm = null, previewToken = "") =>
  post("/api/admin/autolevel", { items, token: previewToken }, {
    ...adminTokenHeaders(token),
    ...aiHeaders(llm?.key, llm?.base, llm?.model),
  });
export const adminAutokp = (items, token, llm = null, previewToken = "") =>
  post("/api/admin/autokp", { items, token: previewToken }, {
    ...adminTokenHeaders(token),
    ...aiHeaders(llm?.key, llm?.base, llm?.model),
  });
export const adminFormatOne = (payload, token) =>
  post("/api/admin/format/one", payload, adminTokenHeaders(token));
export const adminGenerateSolutions = (items, token, llm = null, previewToken = "") =>
  post("/api/admin/solution/gen", { items, token: previewToken }, {
    ...adminTokenHeaders(token),
    ...aiHeaders(llm?.key, llm?.base, llm?.model),
  });
export const adminFillAnswers = (items, token, llm = null, previewToken = "") =>
  post("/api/admin/answer/fill", { items, token: previewToken }, {
    ...adminTokenHeaders(token),
    ...aiHeaders(llm?.key, llm?.base, llm?.model),
  });
export const adminFixLatex = (items, token, llm = null, previewToken = "") =>
  post("/api/admin/latex/fix", { items, token: previewToken }, {
    ...adminTokenHeaders(token),
    ...aiHeaders(llm?.key, llm?.base, llm?.model),
  });
export const adminImportCommit = (payload, token) =>
  post("/api/admin/import/commit", payload, adminTokenHeaders(token));
export const adminImportUndo = (batchId, token) =>
  post("/api/admin/import/undo", { batch_id: batchId }, adminTokenHeaders(token));
export const adminRotateToken = (oldToken, newToken, token) =>
  post("/api/admin/token/rotate", {
    old_token: oldToken,
    new_token: newToken,
  }, adminTokenHeaders(token));

export async function adminExport(fmt, token) {
  const headers = { ...authHeader(), ...adminTokenHeaders(token) };
  let res;
  try {
    res = await fetch(`/api/admin/export?fmt=${encodeURIComponent(fmt)}`, { headers });
  } catch (e) {
    throw new Error("连不上后端服务（是不是服务没起来？）");
  }
  if (!res.ok) {
    let data = {};
    try { data = await res.json(); } catch (e) { /* 忽略非 JSON 错误体 */ }
    if (res.status === 401 && headers.Authorization) throw authExpiredError();
    const err = new Error(apiError(data, res.status));
    err.status = res.status;
    throw err;
  }
  const disposition = res.headers.get("Content-Disposition") || "";
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  return {
    blob: await res.blob(),
    filename: match ? match[1] : `questions.${fmt}`,
  };
}

export const adminQueue = (token) => get("/api/admin/queue", null, adminTokenHeaders(token));
export const retrySeed = (token) => post("/api/admin/seed/retry", {}, adminTokenHeaders(token));
export const adminDeleted = (token) => get("/api/admin/deleted", null, adminTokenHeaders(token));
export const adminRejected = (token) => get("/api/admin/rejected", null, adminTokenHeaders(token));
export const adminFormulaDelimiterPreview = (ids, token) =>
  post("/api/admin/formula-delimiters/preview", { ids }, adminTokenHeaders(token));
export const adminFormulaDelimiterRepair = (payload, token) =>
  post("/api/admin/formula-delimiters/repair", payload, adminTokenHeaders(token));
export const adminFormulaChecked = (questionId, checked, token) =>
  post("/api/admin/formula_checked", { question_id: questionId, checked: !!checked }, adminTokenHeaders(token));
export const adminReview = (payload, token) =>
  post("/api/admin/review", payload, adminTokenHeaders(token));
export const adminReports = (rid, token) =>
  post(`/api/admin/reports/${rid}/handled`, {}, adminTokenHeaders(token));
export const createTeacher = (nickname, password, token) =>
  post("/api/admin/teachers", { nickname, password }, adminTokenHeaders(token));
export const bulkUpdate = (payload, token) =>
  post("/api/admin/bulk_update", payload, adminTokenHeaders(token));
export const autotag = (payload, token, llm = null) =>
  post("/api/admin/autotag", payload, {
    ...adminTokenHeaders(token),
    ...aiHeaders(llm?.key, llm?.base, llm?.model),
  });
export const bulkPass = (items, token) =>
  post("/api/admin/bulk_pass", { items }, adminTokenHeaders(token));

export const editorHeaders = (adminToken, authToken) => {
  const h = { ...adminTokenHeaders(adminToken) };
  if (authToken) h.Authorization = `Bearer ${authToken}`;
  return h;
};
export const patchQuestion = (id, payload, headers) => patch(`/api/questions/${id}`, payload, headers);
export const offlineQuestion = (id, headers) => post(`/api/questions/${id}/offline`, {}, headers);
export const restoreQuestion = (id, headers) => post(`/api/questions/${id}/restore`, {}, headers);
export const softDeleteQuestion = (id, headers) => post(`/api/questions/${id}/delete`, {}, headers);
export const undeleteQuestion = (id, headers) => post(`/api/questions/${id}/undelete`, {}, headers);
export const hardDeleteQuestion = (id, headers) =>
  request(`/api/questions/${id}`, { method: "DELETE", params: { hard: 1 }, headers });
export const editLogs = (id, headers) => get(`/api/questions/${id}/edit_log`, null, headers);
export const rollbackQuestion = (id, logId, headers) =>
  post(`/api/questions/${id}/rollback`, { log_id: logId }, headers);
export const createQuestion = (payload, headers) => post("/api/questions", payload, headers);

// ------------------------------------------------------------------ 题库提交与更新
const QBANK_SYNC_BATCH_SIZE = 5000;
const QBANK_CHANGE_PAGE_LIMIT = 500;
const QBANK_CHANGE_MAX_PAGES = 5;
const QBANK_CLOUD_TIMEOUT = 6000;
const teacherTokenCache = new Map();

function qbankAttemptId(item) {
  const raw = item?.id ?? item?.attempt_id ?? 0;
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function qbankAttemptIds(items) {
  return (Array.isArray(items) ? items : [])
    .map(qbankAttemptId)
    .filter((value) => value > 0);
}

export function countQbankPendingAttempts(items, lastAttemptId = 0) {
  const cursor = Number(lastAttemptId) || 0;
  return qbankAttemptIds(items).filter((id) => id > cursor).length;
}

export function maxQbankAttemptId(items) {
  const ids = qbankAttemptIds(items);
  return ids.length ? Math.max(...ids) : 0;
}

export const recentImports = ({ days = 30, classCode = "" } = {}) => {
  const code = String(classCode || "").trim().toUpperCase();
  const q = new URLSearchParams({ days: String(days) });
  if (code) q.set("class_code", code);
  return get(`/api/teacher/recent_imports?${q.toString()}`);
};

export const publishSelected = (payload) =>
  post("/api/qbank/publish_now", payload);

export const unpublishSelected = (payload) =>
  post("/api/teacher/unpublish_selected", payload);

export const qbankPending = (classCode) => {
  const code = String(classCode || "").trim().toUpperCase();
  return get(`/api/qbank/pending${code ? `?class_code=${encodeURIComponent(code)}` : ""}`);
};
export const qbankPublishNow = (payload) => post("/api/qbank/publish_now", payload);
// 发布到所有人：走云端管理员通道，不需要班级码
export const qbankPublishGlobal = (payload) => post("/api/qbank/publish_global", payload);
export const qbankApply = (payload) => post("/api/qbank/apply", payload);
export const qbankStatus = () => get("/api/qbank/status");
export const qbankVersion = () => get("/api/qbank/version");
export const qbankUpgradeStatus = () => get("/api/qbank/upgrade_status");
export const retryQbankUpgrade = () => post("/api/qbank/upgrade_retry", {});
export const appUpdateStatus = () => get("/api/app/update");
export const checkAppUpdate = () => post("/api/app/update/check", {});
export const applyAppUpdate = () => post("/api/app/update/apply", {});
export const qbankSwitchClass = (classCode, token) =>
  post(
    "/api/qbank/switch_class",
    { class_code: String(classCode || "") },
    token ? { Authorization: `Bearer ${encodeToken(token)}` } : undefined,
  );
export const qbankApplyGlobal = (changes, seq, token) =>
  post(
    "/api/qbank/apply_global",
    { changes, seq },
    token ? { Authorization: `Bearer ${encodeToken(token)}` } : undefined,
  );
export const qbankSyncImagesFromCloud = (payload) =>
  post("/api/qbank/images/sync_from_cloud", payload);
export const qbankMyReports = (userId) =>
  get("/api/qbank/my_reports", { user_id: userId });

function qbankCloudQuery(address, path, className, extra = {}, timeout = 7000) {
  const query = new URLSearchParams();
  Object.entries(extra).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      query.append(key, String(value));
    }
  });
  const suffix = query.toString();
  return syncFetch(address, `${path}${suffix ? `?${suffix}` : ""}`, {
    method: "GET",
    headers: className ? { "X-Class-Secret": className } : {},
  }, timeout);
}

async function qbankCloudJson(address, path, className, extra = {}, timeout = 7000) {
  const response = await qbankCloudQuery(address, path, className, extra, timeout);
  const data = await syncJson(response);
  if (!response.ok) {
    const err = new Error(apiError(data, response.status));
    err.status = response.status;
    throw err;
  }
  return data;
}

export const cloudQbankSeq = (address, classCode, secret) =>
  qbankCloudJson(address, "/api/qbank/seq", secret, { class_code: classCode });

export const cloudQbankChanges = (address, classCode, secret, since, limit = QBANK_CHANGE_PAGE_LIMIT) =>
  qbankCloudJson(address, "/api/qbank/changes", secret, {
    class_code: classCode,
    since,
    limit,
  });

export async function cloudQbankGlobalSeq(address) {
  try {
    const data = await qbankCloudJson(
      address,
      "/api/qbank/global_seq",
      "",
      {},
      QBANK_CLOUD_TIMEOUT,
    );
    return { seq: Number(data?.seq) || 0 };
  } catch (err) {
    return { seq: 0 };
  }
}

export async function cloudQbankGlobalChanges(address, since) {
  try {
    const data = await qbankCloudJson(
      address,
      "/api/qbank/global_changes",
      "",
      { since, limit: QBANK_CHANGE_PAGE_LIMIT },
      QBANK_CLOUD_TIMEOUT,
    );
    return {
      seq: Number(data?.seq) || 0,
      items: Array.isArray(data?.items) ? data.items : [],
    };
  } catch (err) {
    return { seq: 0, items: [] };
  }
}

function teacherCacheKey(address, classCode) {
  return `${normalizeSyncAddress(address)}|${String(classCode || "").trim().toUpperCase()}`;
}

async function requestTeacherToken(address, classCode, secret, force = false) {
  const key = teacherCacheKey(address, classCode);
  if (!force && teacherTokenCache.has(key)) return teacherTokenCache.get(key);
  const response = await syncFetch(address, "/api/teacher/enter", {
    method: "POST",
    headers: { ...JSON_HEADERS },
    body: JSON.stringify({ class_code: classCode, secret }),
  }, 20000);
  const data = await syncJson(response);
  if (!response.ok || !data?.token) {
    const err = new Error(apiError(data, response.status));
    err.status = response.status;
    throw err;
  }
  teacherTokenCache.set(key, data.token);
  return data.token;
}

async function teacherCloudGet(address, path, classCode, token) {
  const response = await syncFetch(
    address,
    `${path}?class_code=${encodeURIComponent(classCode)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    },
    20000,
  );
  const data = await syncJson(response);
  if (!response.ok) {
    const err = new Error(apiError(data, response.status));
    err.status = response.status;
    throw err;
  }
  return data;
}

async function teacherCloudPost(address, path, token, body) {
  const response = await syncFetch(address, path, {
    method: "POST",
    headers: {
      ...JSON_HEADERS,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  }, 20000);
  const data = await syncJson(response);
  if (!response.ok) {
    const err = new Error(apiError(data, response.status));
    err.status = response.status;
    throw err;
  }
  return data;
}

export async function cloudTeacherReports(address, classCode, secret) {
  let token = await requestTeacherToken(address, classCode, secret);
  try {
    return await teacherCloudGet(address, "/api/teacher/reports", classCode, token);
  } catch (err) {
    if (err.status !== 401) throw err;
    token = await requestTeacherToken(address, classCode, secret, true);
    return teacherCloudGet(address, "/api/teacher/reports", classCode, token);
  }
}

export async function cloudTeacherReportsHandled(address, classCode, secret, ids) {
  let token = await requestTeacherToken(address, classCode, secret);
  const body = { class_code: classCode, ids };
  try {
    return await teacherCloudPost(address, "/api/teacher/reports/handled", token, body);
  } catch (err) {
    if (err.status !== 401) throw err;
    token = await requestTeacherToken(address, classCode, secret, true);
    return teacherCloudPost(address, "/api/teacher/reports/handled", token, body);
  }
}

export async function getQbankUpdateInfo({
  address, classCode, secret,
}) {
  if (!address) {
    return { ok: false, silent: true, hasUpdate: false, count: 0 };
  }
  try {
    const local = await qbankStatus();
    const targetClassCode = String(classCode || "").trim().toUpperCase();
    const currentClassCode = String(local?.class_code || "").trim().toUpperCase();
    const needsSwitch = Boolean(
      targetClassCode && targetClassCode !== currentClassCode,
    );
    const [globalRemote, classRemote] = await Promise.all([
      cloudQbankGlobalSeq(address),
      targetClassCode && secret
        ? cloudQbankSeq(address, targetClassCode, secret).catch(() => ({ seq: 0 }))
        : Promise.resolve({ seq: 0 }),
    ]);
    const remoteGlobalSeq = Number(globalRemote?.seq) || 0;
    const appliedGlobalSeq = Number(local?.applied_global_seq) || 0;
    const remoteClassSeq = Number(classRemote?.seq) || 0;
    const appliedClassSeq = Number(local?.applied_seq) || 0;
    const globalCount = Math.max(0, remoteGlobalSeq - appliedGlobalSeq);
    const classCount = needsSwitch
      ? remoteClassSeq
      : Math.max(0, remoteClassSeq - appliedClassSeq);
    const count = classCount + globalCount;
    return {
      ok: true,
      hasUpdate: needsSwitch || count > 0,
      count,
      classCount,
      globalCount,
      needsSwitch,
      remoteClassSeq,
      appliedClassSeq,
      remoteGlobalSeq,
      appliedGlobalSeq,
      updatedAt: classRemote?.updated_at || "",
    };
  } catch (err) {
    return { ok: false, silent: true, hasUpdate: false, count: 0 };
  }
}

function collectQbankImageNames(changes, names) {
  for (const change of Array.isArray(changes) ? changes : []) {
    const images = change?.payload?.images;
    if (!Array.isArray(images)) continue;
    for (const raw of images) {
      const value = String(raw || "").trim();
      if (!value || value.startsWith("/") || value.startsWith("\\") || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
        continue;
      }
      const name = value.replace(/\\/g, "/").split("/").pop();
      if (name) names.add(name);
    }
  }
}

export async function applyQbankUpdates({
  address, classCode, secret, userId, token, onUpdated,
}) {
  const result = {
    ok: true,
    updated: 0,
    classUpdated: 0,
    globalUpdated: 0,
    failed: 0,
    switched: false,
    restored: 0,
    classSeq: 0,
    globalSeq: 0,
    seq: 0,
    remoteSeq: 0,
    updatedAt: "",
    imagesDownloaded: 0,
    imagesFailed: 0,
    imagesUnavailable: false,
    imageMessage: "",
  };
  if (!address) {
    return { ...result, ok: false, silent: true };
  }

  const authToken = String(token || getUser()?.token || "");
  const targetClassCode = String(classCode || "").trim().toUpperCase();
  const imageNames = new Set();
  let local = null;
  try {
    local = await qbankStatus();
    result.classSeq = Number(local?.applied_seq) || 0;
    result.seq = result.classSeq;
    result.globalSeq = Number(local?.applied_global_seq) || 0;
  } catch (err) {
    local = null;
  }

  let classReady = Boolean(local);
  if (targetClassCode && local) {
    const currentClassCode = String(local?.class_code || "").trim().toUpperCase();
    if (targetClassCode !== currentClassCode) {
      try {
        const switched = await qbankSwitchClass(targetClassCode, authToken);
        result.switched = Boolean(switched?.switched);
        result.restored = Number(switched?.restored) || 0;
        if (result.switched) {
          result.classSeq = 0;
          result.globalSeq = 0;
        }
      } catch (err) {
        classReady = false;
      }
    }
  }

  if (classReady && targetClassCode && secret && userId) {
    const changes = [];
    let classUpdatedAt = "";
    try {
      const remote = await cloudQbankSeq(address, targetClassCode, secret);
      const remoteSeq = Number(remote?.seq) || 0;
      result.remoteSeq = remoteSeq;
      let cursor = result.classSeq;
      for (let page = 0; page < QBANK_CHANGE_MAX_PAGES && remoteSeq > cursor; page += 1) {
        const pageResult = await cloudQbankChanges(
          address,
          targetClassCode,
          secret,
          cursor,
        );
        const rows = Array.isArray(pageResult?.changes) ? pageResult.changes : [];
        changes.push(...rows);
        const lastSeq = Number(rows[rows.length - 1]?.seq) || cursor;
        if (lastSeq > cursor) {
          classUpdatedAt = rows[rows.length - 1]?.updated_at || classUpdatedAt;
        }
        if (!pageResult?.has_more || lastSeq <= cursor) break;
        cursor = lastSeq;
      }

      if (changes.length) {
        const applied = await qbankApply({
          changes,
          seq: remoteSeq,
          owner_user_id: userId,
        });
        collectQbankImageNames(changes, imageNames);
        result.classUpdated = Number(applied?.applied) || 0;
        result.failed += Number(applied?.failed) || 0;
        result.classSeq = Number(applied?.seq) || remoteSeq;
      } else {
        result.classSeq = result.classSeq || remoteSeq;
      }
    } catch (err) {
      // 班级更新失败时保留本机已有结果，继续尝试公共题库。
    }
    if (result.classUpdated > 0) result.updatedAt = classUpdatedAt;
  }

  try {
    const remote = await cloudQbankGlobalSeq(address);
    const remoteSeq = Number(remote?.seq) || 0;
    let cursor = result.switched ? 0 : result.globalSeq;
    if (remoteSeq > cursor) {
      const changes = [];
      for (let page = 0; page < QBANK_CHANGE_MAX_PAGES && remoteSeq > cursor; page += 1) {
        const pageResult = await cloudQbankGlobalChanges(address, cursor);
        const rows = Array.isArray(pageResult?.items) ? pageResult.items : [];
        if (!rows.length) break;
        changes.push(...rows);
        const lastSeq = Number(rows[rows.length - 1]?.seq) || cursor;
        if (lastSeq <= cursor) break;
        cursor = lastSeq;
      }
      if (changes.length) {
        const applied = await qbankApplyGlobal(changes, remoteSeq, authToken);
        collectQbankImageNames(changes, imageNames);
        result.globalUpdated = Number(applied?.applied) || 0;
        result.failed += Number(applied?.failed) || 0;
        result.globalSeq = Number(applied?.applied_global_seq) || remoteSeq;
      }
    }
  } catch (err) {
    // 公共题库失败不影响已经应用成功的班级更新。
  }

  if (imageNames.size > 0 && targetClassCode && secret && userId) {
    try {
      const imageResult = await qbankSyncImagesFromCloud({
        cloud_base: address,
        class_code: targetClassCode,
        secret,
        names: [...imageNames],
        owner_user_id: userId,
      });
      result.imagesDownloaded = Number(imageResult?.downloaded) || 0;
      result.imagesFailed = Number(imageResult?.failed) || 0;
      result.imagesUnavailable = imageResult?.available === false;
      result.imageMessage = String(imageResult?.message || "");
    } catch (err) {
      result.imagesUnavailable = true;
    }
  }

  result.updated = result.classUpdated + result.globalUpdated;
  if (result.updated > 0 || result.switched) {
    if (!result.updatedAt) result.updatedAt = new Date().toISOString();
    onUpdated?.(result);
  }
  return result;
}

// 学生报的 5 类原因存在 note 里，这里翻回云端认识的 kind
function qbankReportKind(note) {
  const text = String(note || "");
  if (text.includes("知识点")) return "kp_wrong";
  if (text.includes("答案")) return "answer_wrong";
  if (text.includes("题干")) return "stem_broken";
  if (text.includes("配图") || text.includes("图")) return "image_wrong";
  return "other";
}

export async function submitQbankRecords({
  userId,
  address,
  classCode,
  secret,
  deviceUuid,
  nickname,
  studentNo,
  realName,
  personal = false,
  lastSubmitAttemptId = 0,
  token,
  onSubmitted,
}) {
  if (!userId || !address) {
    throw new Error("先配好同步地址再提交");
  }
  if (!personal && (!classCode || !secret)) {
    throw new Error("先配好班级再提交");
  }
  const [attemptResult, reportResult] = await Promise.all([
    qbankUploadAttempts(),
    qbankMyReports(userId),
  ]);
  const attempts = Array.isArray(attemptResult?.items) ? attemptResult.items : [];
  const reports = (Array.isArray(reportResult?.items) ? reportResult.items : [])
    .map((item) => ({
      qid: String(item?.qid || ""),
      kind: qbankReportKind(item?.note),
      note: String(item?.note || ""),
      created_at: String(item?.created_at || ""),
    }))
    .filter((item) => item.qid);
  const safeNickname = String(nickname || "").trim().slice(0, 12);
  const submittedCount = countQbankPendingAttempts(attempts, lastSubmitAttemptId);
  const maxAttemptId = maxQbankAttemptId(attempts);
  const chunks = [];
  for (let index = 0; index < attempts.length; index += QBANK_SYNC_BATCH_SIZE) {
    chunks.push(attempts.slice(index, index + QBANK_SYNC_BATCH_SIZE));
  }
  if (chunks.length === 0) chunks.push([]);

  for (let index = 0; index < chunks.length; index += 1) {
    await syncReceive(address, {
      class_code: classCode,
      device_uuid: deviceUuid,
      nickname: safeNickname,
      app_version: "1.10",
      student_no: studentNo,
      real_name: realName,
      attempts: chunks[index],
      ...(index === 0 ? { reports } : {}),
    }, secret || "");
  }

  await onSubmitted?.({
    maxAttemptId,
    submittedCount,
    attemptCount: attempts.length,
    reportCount: reports.length,
  });
  const update = personal
    ? null
    : await applyQbankUpdates({
        address,
        classCode,
        secret,
        userId,
        token,
        onUpdated: null,
      });
  return {
    ok: true,
    submittedCount,
    maxAttemptId,
    attemptCount: attempts.length,
    reportCount: reports.length,
    update,
  };
}
