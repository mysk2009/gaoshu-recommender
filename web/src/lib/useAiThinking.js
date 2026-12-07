import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./api";
import { getAiThinking, getLlm, setAiThinking } from "./store";

const capabilityCache = new Map();
const CAPABILITY_CACHE_MS = 10 * 60 * 1000;

function cacheKey(llm) {
  return [llm?.base || "", llm?.model || "", llm?.key || ""].join("\u0000");
}

async function probeCapability() {
  const llm = getLlm();
  if (!String(llm?.key || "").trim()) {
    return {
      available: false,
      reason: "还没填 AI Key，配置后才能使用深度思考",
    };
  }
  const key = cacheKey(llm);
  const cached = capabilityCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.result;
  const pending = api.aiThinkingCapability(
    String(llm.key || "").trim(),
    String(llm.base || "").trim(),
    String(llm.model || "").trim(),
  ).catch((error) => ({
    available: true,
    degraded: true,
    reason: `暂时没探测成功，仍可尝试（${error?.message || "请求失败"}）`,
  }));
  capabilityCache.set(key, {
    result: pending,
    expiresAt: Date.now() + CAPABILITY_CACHE_MS,
  });
  const result = await pending;
  capabilityCache.set(key, {
    result,
    expiresAt: Date.now() + CAPABILITY_CACHE_MS,
  });
  return result;
}

export function useAiThinking(panel, busy, shouldProbe = true) {
  const [enabled, setEnabledState] = useState(() => getAiThinking(panel));
  const [capability, setCapability] = useState({
    status: "checking",
    available: null,
    degraded: false,
    reason: "正在检查当前模型是否支持深度思考",
  });
  const [slow, setSlow] = useState(false);
  const probeSequence = useRef(0);

  const probe = useCallback(async () => {
    const sequence = probeSequence.current + 1;
    probeSequence.current = sequence;
    setCapability((current) => (
      current.status === "checking"
        ? current
        : {
          status: "checking",
          available: null,
          degraded: false,
          reason: "正在检查深度思考能力",
        }
    ));
    const result = await probeCapability();
    if (sequence !== probeSequence.current) return;
    const available = result.available === true;
    setCapability({
      status: available ? "available" : "unavailable",
      available,
      degraded: available && result.degraded === true,
      reason: String(result.reason || ""),
    });
  }, []);

  useEffect(() => {
    if (shouldProbe) probe();
  }, [probe, panel, shouldProbe]);

  const active = Boolean(enabled && capability.available);
  const running = Boolean(active && busy);

  useEffect(() => {
    setSlow(false);
    if (!running) return undefined;
    const timer = window.setTimeout(() => setSlow(true), 10000);
    return () => window.clearTimeout(timer);
  }, [running]);

  const toggle = () => {
    if (capability.status !== "available") return;
    const next = !enabled;
    setEnabledState(next);
    setAiThinking(panel, next);
  };

  let label = `深度思考 ${active ? "开" : "关"}`;
  if (capability.status === "checking") label = "深度思考 检查中";
  else if (running) label = slow ? "还在想，稍等" : "深度思考中…";

  let title = capability.reason;
  if (capability.available && !capability.degraded) {
    title = active
      ? "深度思考已开：回答会先进行更完整推理，耗时通常更长"
      : "深度思考已关：使用普通回答速度";
  }

  return {
    enabled,
    active,
    running,
    slow,
    label,
    title,
    toggle,
    disabled: busy || capability.available === false,
    available: capability.available,
    degraded: capability.degraded,
    checking: capability.status === "checking",
  };
}
