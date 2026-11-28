const STORAGE_KEY = "gs_sound";
const LEVEL_STORAGE_KEY = "gs_sound_level";
const SOUND_EVENT = "gs-sound-change";
export const SOUND_LEVEL_EVENT = "gs-sound-level-change";
const VALID_TONES = new Set([
  "tap", "chip", "select", "open", "page", "ok", "warn", "toggle", "nav",
  "correct", "wrong",
]);
const THROTTLE_MS = 80;
const MASTER_GAIN = 1.9;
const PEAK_CAP = 0.35;

let memoryOn = true;
let memoryLevel = "normal";
let audioContext = null;
let globalCleanup = null;
let toggleSequence = 0;
const lastPlayed = new WeakMap();

function readStoredState() {
  try {
    memoryOn = localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    // 隐私模式或存储受限时沿用当前内存状态。
  }
  return memoryOn;
}

function readStoredLevel() {
  try {
    const value = localStorage.getItem(LEVEL_STORAGE_KEY);
    if (value === "low" || value === "normal") memoryLevel = value;
  } catch {
    // 隐私模式或存储受限时沿用当前内存状态。
  }
  return memoryLevel;
}

function soundState(patch = {}) {
  const previous = typeof window !== "undefined" ? window.__gsSound : null;
  return {
    count: previous?.count || 0,
    on: previous?.on ?? memoryOn,
    byType: { ...(previous?.byType || {}) },
    ...patch,
  };
}

function publishState(on) {
  memoryOn = on;
  if (typeof window !== "undefined") {
    window.__gsSound = soundState({ on });
    window.dispatchEvent(new CustomEvent(SOUND_EVENT, {
      detail: { on, level: memoryLevel },
    }));
  }
}

if (typeof window !== "undefined") {
  readStoredState();
  readStoredLevel();
  window.__gsSound = { count: 0, on: memoryOn, byType: {} };
}

export function isOn() {
  return memoryOn;
}

export function getLevel() {
  return memoryLevel;
}

export function setOn(value) {
  const next = Boolean(value);
  const wasOn = memoryOn;
  memoryOn = next;
  try {
    localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
  } catch {
    // 内存开关仍然生效。
  }
  publishState(next);
  if (next && !wasOn) play("toggle");
  return next;
}

export function setLevel(value) {
  const next = value === "low" ? "low" : "normal";
  memoryLevel = next;
  try {
    localStorage.setItem(LEVEL_STORAGE_KEY, next);
  } catch {
    // 内存音量档仍然生效。
  }
  if (typeof window !== "undefined") {
    window.__gsSound = soundState();
    window.dispatchEvent(new CustomEvent(SOUND_LEVEL_EVENT, {
      detail: { level: next },
    }));
  }
  return next;
}

function ensureAudio() {
  if (typeof window === "undefined") return null;
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  if (!audioContext) {
    try {
      audioContext = new AudioCtor();
    } catch {
      return null;
    }
  }
  return audioContext;
}

function resumeAudio() {
  const context = ensureAudio();
  if (context?.state === "suspended") {
    context.resume().catch(() => {});
  }
  return context;
}

function gainFor(peak) {
  const boostedPeak = Math.min(PEAK_CAP, peak * MASTER_GAIN);
  return boostedPeak * (memoryLevel === "low" ? 0.6 : 1);
}

function tone(
  context,
  frequency,
  start,
  duration,
  {
    endFrequency = frequency,
    peak = 0.045,
    waveform = "sine",
    pitch = 1,
  } = {},
) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const end = start + duration;
  const from = frequency * pitch;
  const to = endFrequency * pitch;

  oscillator.type = waveform;
  oscillator.frequency.setValueAtTime(from, start);
  if (to !== from) {
    oscillator.frequency.exponentialRampToValueAtTime(to, end);
  }

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainFor(peak), start + Math.min(0.006, duration / 3));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(start);
  oscillator.stop(end + 0.005);
}

function paperNoise(context, start, duration, pitch = 1) {
  const frameCount = Math.max(1, Math.ceil(context.sampleRate * duration));
  const buffer = context.createBuffer(1, frameCount, context.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < frameCount; i += 1) {
    channel[i] = Math.random() * 2 - 1;
  }

  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  const end = start + duration;

  source.buffer = buffer;
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(1200 * pitch, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainFor(0.018), start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(context.destination);
  source.start(start);
  source.stop(end + 0.005);
}

function wrongNoise(context, start, duration) {
  const frameCount = Math.max(1, Math.ceil(context.sampleRate * duration));
  const buffer = context.createBuffer(1, frameCount, context.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < frameCount; i += 1) {
    channel[i] = Math.random() * 2 - 1;
  }

  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  const end = start + duration;

  source.buffer = buffer;
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(520, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainFor(0.012), start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(context.destination);
  source.start(start);
  source.stop(end + 0.005);
}

export function play(type = "tap") {
  if (!memoryOn || !VALID_TONES.has(type)) return false;
  if (typeof window !== "undefined") {
    const current = window.__gsSound || { count: 0, on: true, byType: {} };
    window.__gsSound = {
      ...current,
      count: (current.count || 0) + 1,
      on: true,
      byType: {
        ...(current.byType || {}),
        [type]: ((current.byType || {})[type] || 0) + 1,
      },
    };
  }

  const context = resumeAudio();
  if (!context) return true;
  const now = context.currentTime + 0.006;
  const pitch = 0.98 + Math.random() * 0.04;

  if (type === "tap") {
    tone(context, 1180, now, 0.045, { pitch });
  } else if (type === "chip") {
    tone(context, 880, now, 0.045, { pitch });
    tone(context, 1180, now + 0.045, 0.045, { pitch });
  } else if (type === "select") {
    tone(context, 660, now, 0.03, { peak: 0.022, pitch });
    tone(context, 990, now, 0.03, { peak: 0.022, waveform: "triangle", pitch });
  } else if (type === "open") {
    tone(context, 523.25, now, 0.06, { pitch });
    tone(context, 783.99, now + 0.06, 0.06, { pitch });
  } else if (type === "page") {
    paperNoise(context, now, 0.07, pitch);
    tone(context, 400, now, 0.07, { peak: 0.02, pitch });
  } else if (type === "ok") {
    tone(context, 523.25, now, 0.055, { pitch });
    tone(context, 659.25, now + 0.05, 0.055, { pitch });
    tone(context, 783.99, now + 0.1, 0.055, { pitch });
  } else if (type === "warn") {
    tone(context, 320, now, 0.07, { endFrequency: 240, pitch });
  } else if (type === "toggle") {
    const frequency = toggleSequence % 2 === 0 ? 990 : 880;
    toggleSequence += 1;
    tone(context, frequency, now, 0.04, { pitch });
  } else if (type === "nav") {
    tone(context, 740, now, 0.035, { peak: 0.0315, pitch });
  } else if (type === "correct") {
    tone(context, 523.25, now, 0.055, { peak: 0.11 });
    tone(context, 659.25, now + 0.055, 0.055, { peak: 0.11 });
    tone(context, 783.99, now + 0.11, 0.055, { peak: 0.11 });
    tone(context, 1046.5, now + 0.165, 0.14, { peak: 0.11 });
  } else if (type === "wrong") {
    // 低音在笔记本小喇叭上几乎听不见，所以同时给一层中频，并把整体电平抬上来
    tone(context, 320, now, 0.1, { endFrequency: 300, peak: 0.2 });
    tone(context, 240, now + 0.1, 0.1, { endFrequency: 220, peak: 0.19 });
    tone(context, 660, now, 0.06, { peak: 0.07, waveform: "square" });
    wrongNoise(context, now + 0.01, 0.17);
  }
  return true;
}

function targetDisabled(element) {
  return element.matches("button, input, [aria-disabled='true']")
    && (element.disabled || element.getAttribute("aria-disabled") === "true");
}

function feedbackTone(element) {
  const declared = element.getAttribute("data-feedback-type");
  if (VALID_TONES.has(declared)) return declared;
  if (element.matches(".chip")) return "chip";
  if (element.matches(".btn-ok")) return "correct";
  if (element.matches(".btn-bad")) return "wrong";
  const label = element.textContent.trim();
  if (label.includes("做对了")) return "correct";
  if (label.includes("做错了") || label.includes("还是不会")) return "wrong";
  if (label.includes("对答案")) return "tap";
  return null;
}

function toneForTarget(target) {
  const feedback = target.closest("[data-sound='feedback']");
  if (feedback) {
    if (targetDisabled(feedback)) return null;
    const type = feedbackTone(feedback);
    if (type) return { element: feedback, type };
    // 没声明明确音型时不要静音：继续走下面的通用映射（例如「对答案」按普通按钮发声）
  }
  const selectors = [
    [".sound-toggle, [data-sound='toggle']", "toggle"],
    [".btn-ok", "correct"],
    [".btn-bad", "wrong"],
    [".chip, .option", "chip"],
    ["input[type='checkbox'], .qcard.is-sel", "select"],
    [".tree-chapter, .tree-child, .nav a", "nav"],
    [".pager button", "page"],
    [".modal, .solution-toggle, [data-sound='open']", "open"],
    [".btn-primary", "tap"],
    ["button", "tap"],
  ];

  for (const [selector, type] of selectors) {
    const element = target.closest(selector);
    if (!element) continue;
    if (targetDisabled(element)) return null;
    return { element, type };
  }
  return null;
}

function playOnTarget(element, type) {
  const now = performance.now();
  if (now - (lastPlayed.get(element) || 0) < THROTTLE_MS) return false;
  lastPlayed.set(element, now);
  return play(type);
}

function playTarget(target) {
  const action = toneForTarget(target);
  if (!action) return false;
  return playOnTarget(action.element, action.type);
}

export function playForTarget(target, type = "tap") {
  if (!target || !VALID_TONES.has(type)) return play(type);
  return playOnTarget(target, type);
}

export function bindGlobal() {
  if (typeof document === "undefined") return () => {};
  globalCleanup?.();

  const onClick = (event) => {
    resumeAudio();
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    playTarget(target);
  };
  const onKeyDown = (event) => {
    resumeAudio();
    if (event.repeat || (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar")) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("button, .chip, [role='button']")) playTarget(target);
  };

  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);

  globalCleanup = () => {
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    globalCleanup = null;
  };
  return globalCleanup;
}
