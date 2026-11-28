import { formatApiDetail } from "./api";
import { clearUser, getUser } from "./store";

const AUTH_EXPIRED_MESSAGE = "登录已失效，请重新登录";

function authHeaders() {
  const token = String(getUser()?.token || "").trim();
  if (!token) {
    const error = new Error(AUTH_EXPIRED_MESSAGE);
    error.code = "auth_expired";
    error.status = 401;
    throw error;
  }
  return { Authorization: `Bearer ${token}` };
}

function llmHeaders(llm) {
  const headers = {};
  if (llm?.key) headers["X-LLM-Key"] = llm.key;
  if (llm?.base) headers["X-LLM-Base"] = llm.base;
  if (llm?.model) headers["X-LLM-Model"] = llm.model;
  return headers;
}

function authExpiredError() {
  clearUser();
  try {
    window.dispatchEvent(new Event("gs-auth-expired"));
  } catch (e) {
    /* 非浏览器环境只返回错误 */
  }
  const error = new Error(AUTH_EXPIRED_MESSAGE);
  error.code = "auth_expired";
  error.status = 401;
  return error;
}

async function mybankRequest(path, {
  method = "GET",
  params,
  body,
  form,
  llm,
} = {}) {
  let url = path;
  if (params) {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        query.append(key, value);
      }
    });
    const suffix = query.toString();
    if (suffix) url += `${url.includes("?") ? "&" : "?"}${suffix}`;
  }

  const headers = {
    ...authHeaders(),
    ...llmHeaders(llm),
  };
  const options = { method, headers };
  if (form) {
    options.body = form;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch (e) {
    throw new Error("连不上后端服务（是不是服务没起来？）");
  }

  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch (e) {
    data = { detail: text };
  }
  if (!response.ok) {
    if (response.status === 401) throw authExpiredError();
    const error = new Error(formatApiDetail(data?.detail, `请求失败（${response.status}）`));
    error.status = response.status;
    if (data?.detail && typeof data.detail === "object" && !Array.isArray(data.detail)) {
      error.payload = data.detail;
      if (data.detail.code) error.code = String(data.detail.code);
      if (data.detail.pages != null) error.pages = Number(data.detail.pages);
    }
    throw error;
  }
  return data;
}

function multipart(path, file, llm, fields = {}) {
  const form = new FormData();
  form.append("file", file);
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      form.append(key, value);
    }
  });
  return mybankRequest(path, {
    method: "POST",
    form,
    llm,
  });
}

export const mybankImportPreview = (file, llm = null) => (
  multipart("/api/mybank/import/preview", file, llm)
);

export const mybankImportPreviewByToken = (token) => (
  mybankRequest(`/api/mybank/import/preview/${encodeURIComponent(token)}`)
);

export const mybankReloadImportPreview = (token) => (
  mybankRequest(`/api/mybank/import/preview/${encodeURIComponent(token)}/reload`, {
    method: "POST",
  })
);

export const mybankSaveImportPreview = (token, payload) => (
  mybankRequest(`/api/mybank/import/preview/${encodeURIComponent(token)}`, {
    method: "PUT",
    body: payload,
  })
);

export const mybankImportPdfPreview = (file, llm = null) => (
  multipart("/api/mybank/import/pdf/preview", file, llm)
);

export const mybankImportScanPreview = (
  file,
  llm = null,
  pages = "",
  limit = 10,
) => (
  multipart("/api/mybank/import/scan/preview", file, llm, { pages, limit })
);

export const mybankImportScanStatus = (job) => (
  mybankRequest("/api/mybank/import/scan/status", { params: { job } })
);

export const mybankSolutionGen = (items, llm = null, previewToken = "") => (
  mybankRequest("/api/mybank/solution/gen", {
    method: "POST",
    body: { items, token: previewToken },
    llm,
  })
);

export const mybankFillAnswers = (items, llm = null, previewToken = "") => (
  mybankRequest("/api/mybank/answer/fill", {
    method: "POST",
    body: { items, token: previewToken },
    llm,
  })
);

export const mybankLatexFix = (items, llm = null, previewToken = "") => (
  mybankRequest("/api/mybank/latex/fix", {
    method: "POST",
    body: { items, token: previewToken },
    llm,
  })
);

export const mybankAutolevel = (items, llm = null, previewToken = "") => (
  mybankRequest("/api/mybank/autolevel", {
    method: "POST",
    body: { items, token: previewToken },
    llm,
  })
);

export const mybankAutokp = (items, llm = null, previewToken = "") => (
  mybankRequest("/api/mybank/autokp", {
    method: "POST",
    body: { items, token: previewToken },
    llm,
  })
);

export const mybankImportCommit = (payload) => (
  mybankRequest("/api/mybank/import/commit", {
    method: "POST",
    body: payload,
  })
);

export const mybankUndoBatch = (batchId) => (
  mybankRequest("/api/mybank/undo_batch", {
    method: "POST",
    body: { batch_id: batchId },
  })
);
