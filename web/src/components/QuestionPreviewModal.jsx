import React, { useEffect, useState } from "react";
import * as api from "../lib/api";
import { getAdminToken } from "../lib/store";
import Modal from "./Modal";
import Formula from "./Formula";
import QuestionImages from "./QuestionImages";

const TYPE_LABELS = {
  single: "选择", blank: "填空", calc: "计算", proof: "证明",
};

/**
 * 题目预览弹层：给题号就地拉题，把题干、选项、答案、解析、配图完整显示出来。
 * 老师看学生反馈、看待发布的导入题都用它，不用先跳进编辑器。
 */
export default function QuestionPreviewModal({
  qid, question = null, title, onClose, userToken, extraMeta = null,
}) {
  const [data, setData] = useState(question);
  const [error, setError] = useState("");
  const targetId = qid || question?.id || "";

  useEffect(() => {
    if (question) { setData(question); setError(""); return undefined; }
    if (!targetId) return undefined;
    let alive = true;
    setData(null);
    setError("");
    api
      .question(targetId, api.editorHeaders(getAdminToken(), userToken))
      .then((res) => { if (alive) setData(res); })
      .catch((err) => { if (alive) setError(err.message || "题目读取失败"); });
    return () => { alive = false; };
  }, [targetId, userToken, question]);

  const solutionLines = String(data?.solution || "")
    .split(/\n|／/)
    .filter((line) => line.trim());

  return (
    <Modal title={title || `题目 ${targetId}`} onClose={onClose} width={720}>
      {error && <div className="notice" role="alert" style={{ borderLeftColor: "var(--bad)" }}>{error}</div>}
      {!data && !error && <div className="loading">正在读取题目…</div>}

      {data && (
        <>
          <div className="xs dim" style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 10 }}>
            <span>题号 {data.id}</span>
            <span>题型 {TYPE_LABELS[data.type] || data.type || "未分类"}</span>
            <span>难度 {data.level ?? "未标"}</span>
            <span>知识点 {data.kp_main || "未标"}</span>
            {extraMeta}
          </div>

          <div style={{ marginBottom: 12 }}>
            <div className="xs dim" style={{ marginBottom: 4 }}>题干</div>
            <div style={{ lineHeight: 1.9 }}><Formula text={data.stem} block /></div>
            <QuestionImages images={data.images} qid={data.id} />
          </div>

          {data.type === "single" && (data.options || []).length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div className="xs dim" style={{ marginBottom: 4 }}>选项</div>
              {(data.options || []).map((option, index) => (
                <div key={`opt-${index}`} style={{ display: "flex", gap: 8, marginBottom: 4 }}>
                  <em style={{ fontStyle: "normal", color: "var(--ink-3)" }}>{"ABCD"[index] || index + 1}.</em>
                  <span><Formula text={String(option)} /></span>
                </div>
              ))}
            </div>
          )}

          <div style={{ marginBottom: 12 }}>
            <div className="xs dim" style={{ marginBottom: 4 }}>答案</div>
            <div><Formula text={data.answer} /></div>
          </div>

          <div>
            <div className="xs dim" style={{ marginBottom: 4 }}>解析</div>
            {solutionLines.length ? (
              <div style={{ lineHeight: 1.9 }}>
                {solutionLines.map((line, index) => (
                  <div key={`sol-${index}`} style={{ display: "flex", gap: 8, marginBottom: 4 }}>
                    <em style={{ fontStyle: "normal", color: "var(--ink-3)" }}>{String(index + 1).padStart(2, "0")}</em>
                    <span><Formula text={line} /></span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="dim xs">这道题没有解析。</div>
            )}
          </div>

          {data.source && <div className="dim xs" style={{ marginTop: 12 }}>出处 {data.source}</div>}
        </>
      )}
    </Modal>
  );
}
