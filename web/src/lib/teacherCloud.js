import {
  getTeacherCloudBaseSetting,
  setTeacherCloudBaseSetting,
} from "./store.js";

export const DEFAULT_TEACHER_CLOUD_BASE = "https://gaoshu-cloud.onrender.com";
export const TEACHER_CLOUD_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const LOCAL_NICKNAME_MISSING_CODE = "local_nickname_not_found";

function normalizeBase(value) {
  let base = String(value || "").trim();
  if (!base) return "";
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  return base.replace(/\/+$/, "");
}

export function getTeacherCloudBase() {
  const configured = getTeacherCloudBaseSetting();
  const fromEnv = import.meta.env?.VITE_TEACHER_CLOUD_BASE_URL
    || import.meta.env?.VITE_TEACHER_CLOUD_URL
    || "";
  return normalizeBase(configured || fromEnv)
    || DEFAULT_TEACHER_CLOUD_BASE;
}

export { setTeacherCloudBaseSetting };

export function isLocalNicknameMissingError(err) {
  return err?.status === 404 && err?.code === LOCAL_NICKNAME_MISSING_CODE;
}

function cloudErrorMessage(data, status) {
  const detail = data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail.trim();
  if (detail && typeof detail === "object") {
    const message = detail.message || detail.detail;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return `云端教师账号登录失败（${status}）`;
}

function normalizeTeacherResult(data, base, nowMs) {
  const teacher = data?.teacher;
  if (!data?.ok || !data?.token || !teacher || teacher.id == null || !teacher.nickname) {
    throw new Error("云端教师账号返回的数据不完整");
  }
  const cacheExpiresAt = nowMs + TEACHER_CLOUD_SESSION_TTL_MS;
  const tokenExpiresAt = Date.parse(data.expires_at || "");
  const expiresAt = Number.isFinite(tokenExpiresAt)
    ? Math.min(cacheExpiresAt, tokenExpiresAt)
    : cacheExpiresAt;
  return {
    user_id: teacher.id,
    nickname: teacher.nickname,
    role: "teacher",
    class_code: null,
    token: data.token,
    auth_source: "teacher_cloud",
    auth_expires_at: new Date(expiresAt).toISOString(),
    cloud_base: base,
  };
}

export async function loginTeacherCloud(
  nickname,
  password,
  { base, fetchImpl, now = Date.now } = {},
) {
  const cloudBase = normalizeBase(base) || getTeacherCloudBase();
  const requestFetch = fetchImpl || globalThis.fetch;
  if (typeof requestFetch !== "function") {
    throw new Error("当前环境不支持云端教师账号登录");
  }

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? globalThis.setTimeout(() => controller.abort(), 15000) : 0;
  let response;
  try {
    response = await requestFetch(`${cloudBase}/api/teacher-accounts/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname: String(nickname || "").trim(), password: String(password || "") }),
      credentials: "omit",
      signal: controller?.signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error("云端教师账号服务连接超时，请检查网络后重试");
    }
    throw new Error("连不上云端教师账号服务，请检查网络后重试");
  } finally {
    if (timer) globalThis.clearTimeout(timer);
  }

  let data = null;
  try {
    data = await response.json();
  } catch (err) {
    /* 错误响应也可能不是 JSON，下面按状态码兜底。 */
  }
  if (!response.ok) {
    const error = new Error(cloudErrorMessage(data, response.status));
    error.status = response.status;
    throw error;
  }

  const nowMs = Number(now());
  return normalizeTeacherResult(data, cloudBase, Number.isFinite(nowMs) ? nowMs : Date.now());
}

export async function loginWithTeacherCloudFallback(
  nickname,
  password,
  localLogin,
  cloudOptions = {},
) {
  try {
    return await localLogin(nickname, password);
  } catch (err) {
    if (!isLocalNicknameMissingError(err)) throw err;
  }
  return loginTeacherCloud(nickname, password, cloudOptions);
}
