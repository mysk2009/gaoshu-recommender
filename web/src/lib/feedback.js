// 反馈邮箱：学生和老师分开收，改这里就行
export const STUDENT_FEEDBACK_EMAIL = "mysk2008@outlook.com";
export const TEACHER_FEEDBACK_EMAIL = "1556804606@qq.com";

function feedbackAddress(kind) {
  return kind === "teacher" ? TEACHER_FEEDBACK_EMAIL : STUDENT_FEEDBACK_EMAIL;
}

export function feedbackMailto(kind = "student", ctx = {}) {
  const to = feedbackAddress(kind);
  const who = kind === "teacher" ? "老师" : "学生";
  const subject = `[${who}反馈] ${ctx.title || "使用建议"}`;
  const body = [
    `角色：${who}`,
    `版本：${ctx.version || ""}`,
    `设备：${ctx.device || ""}`,
    `页面：${ctx.page || ""}`,
    "",
    "问题或建议（请写在这行下面）：",
    "",
  ].join("\n");
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

async function copyFeedbackAddress(kind) {
  const email = feedbackAddress(kind);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(email);
      return true;
    }
  } catch (error) {
    // 继续走兼容复制。
  }

  try {
    const input = document.createElement("textarea");
    input.value = email;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    const copied = document.execCommand("copy");
    input.remove();
    return copied;
  } catch (error) {
    return false;
  }
}

export function launchFeedback(kind, ctx = {}, { onCopyFallback } = {}) {
  const mailto = feedbackMailto(kind, ctx);
  let leftPage = false;
  const markLeftPage = () => {
    if (document.visibilityState === "hidden") leftPage = true;
  };

  try {
    document.addEventListener("visibilitychange", markLeftPage);
    window.location.href = mailto;
  } catch (error) {
    copyFeedbackAddress(kind).then((copied) => {
      if (copied) onCopyFallback?.();
    });
    return;
  }

  // mailto 没有可靠的唤起失败事件；页面仍停留在前台时复制地址兜底。
  window.setTimeout(() => {
    document.removeEventListener("visibilitychange", markLeftPage);
    if (leftPage || document.visibilityState !== "visible") return;
    if (typeof document.hasFocus === "function" && !document.hasFocus()) return;
    copyFeedbackAddress(kind).then((copied) => {
      if (copied) onCopyFallback?.();
    });
  }, 1200);
}
