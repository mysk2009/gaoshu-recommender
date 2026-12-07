export const CUSTOM_BACKGROUND_KEY = "ui.customBackgrounds.v1";
export const CUSTOM_BACKGROUND_EVENT = "gs-custom-background-change";
export const CUSTOM_BACKGROUND_DB_NAME = "gaoshu-ui";
export const CUSTOM_BACKGROUND_STORE = "backgrounds";
export const MAX_CUSTOM_BACKGROUNDS = 40;
export const MAX_CUSTOM_BACKGROUND_BYTES = 350 * 1024;
export const MAX_CUSTOM_BACKGROUND_TOTAL_BYTES = 200 * 1024 * 1024;
export const MAX_CUSTOM_BACKGROUND_SIDE = 1600;
export const CUSTOM_BACKGROUND_FULL_MESSAGE = "最多 40 张";
export const CUSTOM_BACKGROUND_TOTAL_LIMIT_MESSAGE = "图片太多，请删几张";
const JPEG_QUALITY = 0.72;
const TARGET_CUSTOM_BACKGROUND_BYTES = 240 * 1024;
const DB_VERSION = 1;

const DEFAULT_CONFIG = {
  enabled: false,
  intervalMinutes: 10,
  order: [],
  activeId: "",
};

let databasePromise = null;
let migrationPromise = null;
let migrationNotice = null;

function clampInterval(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return DEFAULT_CONFIG.intervalMinutes;
  return Math.max(1, Math.min(1440, number));
}

function uniqueIds(values) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : []).filter((value) => typeof value === "string" && value),
  ));
}

function normalizeConfig(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    enabled: Boolean(source.enabled),
    intervalMinutes: clampInterval(source.intervalMinutes),
    order: uniqueIds(source.order),
    activeId: typeof source.activeId === "string" ? source.activeId : "",
  };
}

function readStoredConfig() {
  try {
    const raw = window.localStorage.getItem(CUSTOM_BACKGROUND_KEY);
    if (!raw) return { config: { ...DEFAULT_CONFIG }, raw: "", source: null };
    const source = JSON.parse(raw);
    return { config: normalizeConfig(source), raw, source };
  } catch (error) {
    return { config: { ...DEFAULT_CONFIG }, raw: "", source: null };
  }
}

function writeStoredConfig(config, remainingImages = []) {
  const normalized = normalizeConfig(config);
  const value = {
    ...normalized,
    // Old versions kept base64 here. Keep only images that failed to migrate.
    images: Array.isArray(remainingImages) ? remainingImages : [],
  };
  window.localStorage.setItem(CUSTOM_BACKGROUND_KEY, JSON.stringify(value));
  return normalized;
}

function dispatchChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CUSTOM_BACKGROUND_EVENT));
  }
}

export function consumeBackgroundMigrationNotice() {
  const notice = migrationNotice;
  migrationNotice = null;
  return notice;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB 请求失败"));
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB 事务失败"));
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB 事务已取消"));
  });
}

function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("当前浏览器不支持 IndexedDB"));
      return;
    }
    const request = indexedDB.open(CUSTOM_BACKGROUND_DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(CUSTOM_BACKGROUND_STORE)) {
        const store = database.createObjectStore(CUSTOM_BACKGROUND_STORE, { keyPath: "id" });
        store.createIndex("addedAt", "addedAt", { unique: false });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error("无法打开 IndexedDB"));
    request.onblocked = () => reject(new Error("IndexedDB 正在被其他页面占用，请关闭旧页面后重试"));
  });
  databasePromise.catch(() => {
    databasePromise = null;
  });
  return databasePromise;
}

async function readAllBackgroundRecords() {
  const database = await openDatabase();
  const transaction = database.transaction(CUSTOM_BACKGROUND_STORE, "readonly");
  const records = await requestResult(transaction.objectStore(CUSTOM_BACKGROUND_STORE).getAll());
  await transactionComplete(transaction);
  return records;
}

function normalizedLegacyImages(source) {
  if (!Array.isArray(source?.images)) return [];
  return source.images
    .filter((image) => (
      image
      && typeof image === "object"
      && typeof image.data === "string"
      && /^data:image\//i.test(image.data)
    ))
    .slice(0, MAX_CUSTOM_BACKGROUNDS)
    .map((image, index) => ({
      id: typeof image.id === "string" && image.id
        ? image.id
        : `bg-legacy-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
      name: String(image.name || "背景图片"),
      data: image.data,
    }));
}

function dataUrlToBlob(dataUrl) {
  const match = String(dataUrl || "").match(/^data:([^;,]+)(;base64)?,(.*)$/i);
  if (!match || !/^image\//i.test(match[1])) throw new Error("旧背景图格式无法识别");
  if (!match[2]) {
    return new Blob([decodeURIComponent(match[3])], { type: match[1] });
  }
  const binary = window.atob(match[3]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: match[1] });
}

function imageDimensions(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
    });
    image.onerror = () => reject(new Error("旧背景图无法读取"));
    image.src = url;
  });
}

async function blobDimensions(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      const dimensions = { width: bitmap.width, height: bitmap.height };
      bitmap.close?.();
      return dimensions;
    } catch (error) {
      // Fall through to the Image element path for SVG and older browsers.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await imageDimensions(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function migrateLegacyBackgrounds() {
  if (migrationPromise) return migrationPromise;
  migrationPromise = (async () => {
    const { config, source } = readStoredConfig();
    const legacyImages = normalizedLegacyImages(source);
    if (!legacyImages.length) {
      if (source) writeStoredConfig(config);
      return;
    }

    const records = await readAllBackgroundRecords();
    const recordById = new Map(records.map((record) => [record.id, record]));
    const successfulIds = [];
    const failedImages = [];

    for (const image of legacyImages) {
      try {
        if (!recordById.has(image.id)) {
          const blob = dataUrlToBlob(image.data);
          const dimensions = await blobDimensions(blob);
          const record = {
            id: image.id,
            name: image.name,
            blob,
            width: dimensions.width,
            height: dimensions.height,
            bytes: blob.size,
            addedAt: Date.now(),
          };
          const database = await openDatabase();
          const transaction = database.transaction(CUSTOM_BACKGROUND_STORE, "readwrite");
          transaction.objectStore(CUSTOM_BACKGROUND_STORE).put(record);
          await transactionComplete(transaction);
          recordById.set(record.id, record);
        }
        successfulIds.push(image.id);
      } catch (error) {
        failedImages.push(image);
      }
    }

    const allIds = Array.from(recordById.keys());
    const order = uniqueIds([
      ...config.order.filter((id) => allIds.includes(id)),
      ...allIds.filter((id) => !config.order.includes(id)),
    ]);
    const activeId = allIds.includes(config.activeId)
      ? config.activeId
      : (order[0] || "");
    let migratedConfig = { ...config, order, activeId };
    try {
      migratedConfig = writeStoredConfig({ ...config, order, activeId }, failedImages);
    } catch (error) {
      migrationNotice = {
        migrated: successfulIds.length,
        failed: 0,
        message: "旧背景图已迁移到 IndexedDB，但本地旧数据清理失败，原数据仍保留",
      };
    }

    if (failedImages.length) {
      migrationNotice = {
        migrated: successfulIds.length,
        failed: failedImages.length,
        message: `${failedImages.length} 张旧背景图迁移失败，已保留在本机存储中`,
      };
    }
    return migratedConfig;
  })();
  migrationPromise.catch(() => {
    migrationPromise = null;
  });
  return migrationPromise;
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`无法读取 ${file.name || "这张图片"}`));
    };
    image.src = url;
  });
}

function canvasJpegBlob(image, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("浏览器无法压缩这张图片"));
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("浏览器无法压缩这张图片"));
      },
      "image/jpeg",
      JPEG_QUALITY,
    );
  });
}

export async function compressCustomBackground(file) {
  if (!String(file?.type || "").startsWith("image/")) {
    throw new Error("只能拖图片进来");
  }
  const image = await readImage(file);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) throw new Error(`无法识别 ${file.name || "图片"} 的尺寸`);
  let scale = Math.min(1, MAX_CUSTOM_BACKGROUND_SIDE / Math.max(sourceWidth, sourceHeight));
  let width = Math.max(1, Math.round(sourceWidth * scale));
  let height = Math.max(1, Math.round(sourceHeight * scale));
  let blob = await canvasJpegBlob(image, width, height);

  while (blob.size > TARGET_CUSTOM_BACKGROUND_BYTES && width > 320 && height > 180) {
    scale *= 0.84;
    width = Math.max(1, Math.round(sourceWidth * scale));
    height = Math.max(1, Math.round(sourceHeight * scale));
    blob = await canvasJpegBlob(image, width, height);
  }
  if (blob.size > MAX_CUSTOM_BACKGROUND_BYTES) {
    throw new Error(`${file.name || "这张图片"}压缩后仍超过 350KB`);
  }

  return {
    id: `bg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    name: file.name || "背景图片",
    blob,
    width,
    height,
    bytes: blob.size,
  };
}

export async function listBackgrounds() {
  await migrateLegacyBackgrounds();
  const [records, config] = await Promise.all([
    readAllBackgroundRecords(),
    getConfig(),
  ]);
  const byId = new Map(records.map((record) => [record.id, record]));
  const ordered = [
    ...config.order.map((id) => byId.get(id)).filter(Boolean),
    ...records
      .filter((record) => !config.order.includes(record.id))
      .sort((left, right) => Number(left.addedAt || 0) - Number(right.addedAt || 0)),
  ];
  return ordered.map((record) => ({
    id: record.id,
    name: record.name,
    width: record.width,
    height: record.height,
    bytes: Number(record.bytes || record.blob?.size || 0),
    addedAt: record.addedAt,
    url: URL.createObjectURL(record.blob),
  }));
}

export async function addBackground(file) {
  try {
    await migrateLegacyBackgrounds();
    const initialRecords = await readAllBackgroundRecords();
    if (initialRecords.length >= MAX_CUSTOM_BACKGROUNDS) {
      return { ok: false, reason: CUSTOM_BACKGROUND_FULL_MESSAGE };
    }
    const compressed = await compressCustomBackground(file);
    const records = await readAllBackgroundRecords();
    if (records.length >= MAX_CUSTOM_BACKGROUNDS) {
      return { ok: false, reason: CUSTOM_BACKGROUND_FULL_MESSAGE };
    }
    const totalBytes = records.reduce(
      (total, record) => total + Number(record.bytes || record.blob?.size || 0),
      0,
    );
    if (totalBytes + compressed.bytes > MAX_CUSTOM_BACKGROUND_TOTAL_BYTES) {
      return { ok: false, reason: CUSTOM_BACKGROUND_TOTAL_LIMIT_MESSAGE };
    }

    const record = {
      id: compressed.id,
      name: compressed.name,
      blob: compressed.blob,
      width: compressed.width,
      height: compressed.height,
      bytes: compressed.bytes,
      addedAt: Date.now(),
    };
    const database = await openDatabase();
    const transaction = database.transaction(CUSTOM_BACKGROUND_STORE, "readwrite");
    const store = transaction.objectStore(CUSTOM_BACKGROUND_STORE);
    store.put(record);
    await transactionComplete(transaction);

    const config = await getConfig();
    const order = uniqueIds([...config.order, record.id]);
    try {
      await setConfig({
        order,
        activeId: config.activeId || record.id,
      });
    } catch (error) {
      // The Blob is already safely stored. The fallback order uses addedAt.
      dispatchChange();
    }
    return { ok: true, id: record.id };
  } catch (error) {
    return {
      ok: false,
      reason: error?.message || "背景图保存失败，请重试",
    };
  }
}

export async function removeBackground(id) {
  await migrateLegacyBackgrounds();
  const database = await openDatabase();
  const transaction = database.transaction(CUSTOM_BACKGROUND_STORE, "readwrite");
  transaction.objectStore(CUSTOM_BACKGROUND_STORE).delete(id);
  await transactionComplete(transaction);

  const [records, config] = await Promise.all([
    readAllBackgroundRecords(),
    getConfig(),
  ]);
  const remainingIds = records.map((record) => record.id);
  const order = config.order.filter((candidate) => remainingIds.includes(candidate));
  const activeId = config.activeId === id || !remainingIds.includes(config.activeId)
    ? (order[0] || remainingIds[0] || "")
    : config.activeId;
  try {
    await setConfig({ order, activeId });
  } catch (error) {
    dispatchChange();
  }
  return { ok: true };
}

export async function getConfig() {
  await migrateLegacyBackgrounds();
  return readStoredConfig().config;
}

export async function setConfig(patch) {
  await migrateLegacyBackgrounds();
  const current = readStoredConfig().config;
  const next = normalizeConfig({
    ...current,
    ...(patch && typeof patch === "object" ? patch : {}),
  });
  writeStoredConfig(next);
  dispatchChange();
  return next;
}

export async function getActiveBackground() {
  await migrateLegacyBackgrounds();
  const [records, config] = await Promise.all([
    readAllBackgroundRecords(),
    getConfig(),
  ]);
  if (!records.length) return null;
  const record = records.find((candidate) => candidate.id === config.activeId)
    || records.find((candidate) => candidate.id === config.order[0])
    || records.sort((left, right) => Number(left.addedAt || 0) - Number(right.addedAt || 0))[0];
  if (!record) return null;
  return {
    id: record.id,
    name: record.name,
    width: record.width,
    height: record.height,
    bytes: Number(record.bytes || record.blob?.size || 0),
    addedAt: record.addedAt,
    url: URL.createObjectURL(record.blob),
  };
}

export function revokeBackgroundUrls(images) {
  (images || []).forEach((image) => {
    if (image?.url) URL.revokeObjectURL(image.url);
  });
}

export function subscribeCustomBackgrounds(listener) {
  const sync = () => listener();
  const onStorage = (event) => {
    if (event.key === CUSTOM_BACKGROUND_KEY) sync();
  };
  window.addEventListener(CUSTOM_BACKGROUND_EVENT, sync);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CUSTOM_BACKGROUND_EVENT, sync);
    window.removeEventListener("storage", onStorage);
  };
}

export function estimateDataUrlBytes(dataUrl) {
  const comma = String(dataUrl || "").indexOf(",");
  if (comma < 0) return 0;
  const payload = dataUrl.slice(comma + 1);
  return Math.floor((payload.length * 3) / 4) - (/==$/.test(payload) ? 2 : /=$/.test(payload) ? 1 : 0);
}

export function totalCustomBackgroundBytes(images) {
  return (images || []).reduce((total, image) => (
    total + Number(image?.bytes ?? estimateDataUrlBytes(image?.data) ?? 0)
  ), 0);
}
