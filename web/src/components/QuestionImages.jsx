import React, { useEffect, useState } from "react";
import * as api from "../lib/api";
import Modal from "./Modal";

const imageCache = new Map();

const imageUrl = (value) => {
  const raw = String(value || "").trim();
  if (!raw || raw.startsWith("/") || /^https?:/i.test(raw) || raw.startsWith("data:")) {
    return raw;
  }
  const name = raw.split(/[\\/]/).pop();
  return `/images/${encodeURIComponent(name)}`;
};

export default function QuestionImages({ images, qid, enabled = false, compact = false }) {
  const [active, setActive] = useState("");
  const [loaded, setLoaded] = useState(() => images || imageCache.get(qid) || []);

  useEffect(() => {
    if (images) {
      imageCache.set(qid, images);
      setLoaded(images);
      return undefined;
    }
    if (!qid || !enabled) {
      setLoaded([]);
      return undefined;
    }
    if (imageCache.has(qid)) {
      setLoaded(imageCache.get(qid));
      return undefined;
    }
    let alive = true;
    api.question(qid)
      .then((question) => {
        const next = question.images || [];
        imageCache.set(qid, next);
        if (alive) setLoaded(next);
      })
      .catch(() => { if (alive) setLoaded([]); });
    return () => { alive = false; };
  }, [images, qid, enabled]);

  const urls = [...new Set((loaded || []).filter(Boolean).map(imageUrl))];
  if (urls.length === 0) return null;

  return (
    <div
      className={`question-images ${compact ? "is-compact" : ""}`.trim()}
      onClick={(event) => event.stopPropagation()}
    >
      {urls.map((url, index) => (
        <button
          key={url}
          type="button"
          className="question-image-button"
          onClick={() => setActive(url)}
          aria-label={`放大第 ${index + 1} 张题目配图`}
        >
          <img src={url} alt={`题目配图 ${index + 1}`} loading="lazy" />
        </button>
      ))}
      {active && (
        <Modal onClose={() => setActive("")} width={1040} className="question-image-modal">
          <img className="question-image-full" src={active} alt="题目配图放大" />
        </Modal>
      )}
    </div>
  );
}
