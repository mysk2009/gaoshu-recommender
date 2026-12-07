import { getStudentQbankSettings, getSyncDeviceUuid, getUser } from "./store";

const PING_URL = "https://gaoshu-cloud.onrender.com/api/telemetry/ping";
const HEARTBEAT_SEC = 300;

let startedAt = 0;
let endedAt = 0;
let heartbeatCount = 0;
let started = false;
let ended = false;

function basePayload(eventType, durationSec = 0) {
  const settings = getStudentQbankSettings();
  const user = getUser();
  const nickname = String(user?.nickname || "老师").trim().slice(0, 12);
  return {
    device_uuid: getSyncDeviceUuid(),
    class_code: String(settings?.classCode || ""),
    nickname,
    app_version: "2.0",
    platform: "desktop",
    event_type: eventType,
    duration_sec: durationSec,
  };
}

async function send(payload) {
  try {
    const options = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    };
    if (payload.event_type === "session_end") options.keepalive = true;
    await fetch(PING_URL, options);
  } catch (e) {
    /* 遥测失败不能影响做题 */
  }
}

export function startSession() {
  if (started) return;
  started = true;
  ended = false;
  startedAt = Date.now();
  endedAt = 0;
  heartbeatCount = 0;
  void send(basePayload("session_start"));
}

export function heartbeat() {
  if (!started || ended) return;
  heartbeatCount += 1;
  void send(basePayload("session_heartbeat", HEARTBEAT_SEC));
}

export function endSession() {
  if (!started || ended) return;
  ended = true;
  endedAt = Date.now();
  const elapsedSec = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;
  const reportedSec = heartbeatCount * HEARTBEAT_SEC;
  const remainingSec = Math.min(86400, Math.max(0, elapsedSec - reportedSec));
  const payload = basePayload("session_end", remainingSec);
  const request = send(payload);
  started = false;
  startedAt = 0;
  endedAt = 0;
  heartbeatCount = 0;
  void request;
}

export function isSessionEnded() {
  return ended;
}
