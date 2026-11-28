import React, { useEffect, useState } from "react";
import * as api from "../lib/api";
import Formula from "./Formula";
import Modal from "./Modal";
import QuestionImages from "./QuestionImages";

export default function SolutionModal({ qid, onClose, onOpenPractice }) {
  const [question, setQuestion] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setQuestion(null);
    setLoading(true);
    setError("");
    api.question(qid)
      .then((data) => {
        if (alive) setQuestion(data);
      })
      .catch(() => {
        if (alive) setError("解析读取失败，请稍后重试。");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [qid, retryTick]);

  return (
    <Modal
      title={`题目解析 · ${qid}`}
      onClose={onClose}
      width={960}
      className="solution-modal"
      showClose
    >
      <div className="solution-modal-scroll">
        {loading && <div className="loading">解析读取中…</div>}
        {error && (
          <div className="solution-modal-error">
            <div>{error}</div>
            <button type="button" className="btn btn-sm" onClick={() => setRetryTick((n) => n + 1)}>
              重试
            </button>
          </div>
        )}
        {question && (
          <div className="solution-modal-content">
            <section className="solution-modal-section">
              <div className="label">题干</div>
              <div className="solution-modal-stem">
                <Formula text={question.stem} block />
              </div>
              <QuestionImages
                images={question.images}
                qid={question.id}
                enabled={question.has_image}
              />
            </section>

            <section className="solution-modal-section">
              <div className="label">答案</div>
              <div className="solution-modal-answer">
                <Formula text={question.answer} block />
              </div>
            </section>

            <section className="solution-modal-section">
              <div className="label">解析</div>
              {question.solution?.length ? (
                <ol className="solution-modal-steps">
                  {question.solution.map((step, index) => (
                    <li key={index}>
                      <span className="solution-modal-step-no">{String(index + 1).padStart(2, "0")}</span>
                      <div className="solution-modal-step-body">
                        <Formula text={step} block />
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="dim sm">暂无分步解析。</div>
              )}
            </section>

            {onOpenPractice && (
              <div className="solution-modal-actions">
                <button type="button" className="btn btn-primary" onClick={() => onOpenPractice(question)}>
                  打开这道题
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
