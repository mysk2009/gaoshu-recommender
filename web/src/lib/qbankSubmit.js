import * as api from "./api";
import {
  getStudentQbankSettings,
  getSyncDeviceUuid,
  getQbankLastSubmitAttemptId,
  setQbankLastSubmitAttemptId,
  setQbankReportedCount,
  setQbankLastUpdateAt,
} from "./store";

/**
 * 把本机做完的题和学生反馈交给老师。
 *
 * 题库页、做题页、工作台三处都调这一个函数：参数拼装、进度记录、失败提示
 * 只写一份，避免三处各写一遍导致行为不一致。
 *
 * 返回 { ok, message, reason, result }，调用方只负责把 message 显示出来，
 * 以及自己的界面刷新；不要在这里跳转页面。
 */
export async function submitToTeacher({ user, token } = {}) {
  if (!user) {
    return { ok: false, reason: "not-logged-in", message: "先登录才能交" };
  }

  const config = getStudentQbankSettings();
  if (!config.configured) {
    return {
      ok: false,
      reason: "not-configured",
      message: "还没填班级口令，到设置里填一次就能交",
    };
  }

  const address = config.address || api.DEFAULT_SYNC_ADDRESS;

  try {
    const result = await api.submitQbankRecords({
      userId: user.user_id,
      address,
      classCode: config.classCode,
      secret: config.secret,
      deviceUuid: getSyncDeviceUuid(),
      nickname: user.nickname,
      studentNo: config.studentNo,
      realName: config.realName,
      lastSubmitAttemptId: getQbankLastSubmitAttemptId(),
      token: token || user.token,
      onSubmitted: ({ maxAttemptId, reportCount }) => {
        setQbankLastSubmitAttemptId(maxAttemptId);
        setQbankReportedCount(reportCount);
      },
    });

    const parts = [`已交给老师 · ${result.submittedCount} 条`];
    if (Number(result.reportCount) > 0) {
      parts.push(`反馈 ${result.reportCount} 条`);
    }
    if (result.update?.ok && Number(result.update.updated) > 0) {
      setQbankLastUpdateAt(result.update.updatedAt);
      parts.push(`题库更新了 ${result.update.updated} 处`);
    }

    return { ok: true, result, message: parts.join("，") };
  } catch (e) {
    const raw = String(e?.message || "");
    const message =
      raw && raw !== "Failed to fetch" && raw !== "Load failed"
        ? raw
        : "暂时连不上，稍后再试";
    return { ok: false, reason: "failed", message };
  }
}
