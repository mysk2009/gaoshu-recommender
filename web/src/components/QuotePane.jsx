import { useEffect, useMemo, useRef, useState } from "react";
import { QUOTES } from "../lib/quotes";

const BREAK_PUNCTUATION = /[，。；：！？]/;

function nearestBreak(text, from, to, target) {
  let best = -1;
  for (let index = Math.max(0, from); index < Math.min(text.length - 1, to); index += 1) {
    if (!BREAK_PUNCTUATION.test(text[index])) continue;
    if (best < 0 || Math.abs(index - target) < Math.abs(best - target)) {
      best = index;
    }
  }
  return best;
}

function splitQuoteText(text) {
  if (text.length < 22) return [text];

  const lineCount = 2;
  const cuts = [];
  let start = 0;

  for (let line = 1; line < lineCount; line += 1) {
    const target = Math.round((text.length * line) / lineCount);
    const radius = Math.max(2, Math.round(text.length / 10));
    const found = nearestBreak(
      text,
      Math.max(start + 5, target - radius),
      Math.min(text.length - 3, target + radius + 1),
      target,
    );
    const cut = found >= 0 ? found + 1 : target;
    if (cut > start && cut < text.length) {
      cuts.push(cut);
      start = cut;
    }
  }

  const lines = [];
  let cursor = 0;
  cuts.forEach((cut) => {
    lines.push(text.slice(cursor, cut));
    cursor = cut;
  });
  lines.push(text.slice(cursor));
  return lines;
}

function currentGroupSize() {
  if (typeof window === "undefined") return 1;
  const width = window.innerWidth;
  return width >= 1280 ? 3 : width >= 720 ? 2 : 1;
}

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function pickGroup(byTag, tagCycle, cursor, size, previousGroup) {
  const availableTags = tagCycle.filter((tag) => byTag.has(tag));
  if (!availableTags.length) return [];

  const previousTexts = new Set(previousGroup.map(({ quote }) => quote.text));
  const usedTexts = new Set();
  const count = Math.min(size, availableTags.length);

  return Array.from({ length: count }, (_, offset) => {
    const tag = availableTags[(cursor + offset) % availableTags.length];
    const pool = byTag.get(tag) || [];
    const freshPool = pool.filter(
      ({ quote }) => !previousTexts.has(quote.text) && !usedTexts.has(quote.text),
    );
    const source = freshPool.length ? freshPool : pool;
    const picked = source[Math.floor(Math.random() * source.length)];
    usedTexts.add(picked.quote.text);
    return picked;
  });
}

export default function QuotePane() {
  const byTag = useMemo(() => {
    const map = new Map();
    QUOTES.forEach((quote, quoteIndex) => {
      const tag = quote.tag || "数学";
      if (!map.has(tag)) map.set(tag, []);
      map.get(tag).push({ quote, quoteIndex });
    });
    return map;
  }, []);
  const tagCycleRef = useRef(null);
  if (!tagCycleRef.current) {
    tagCycleRef.current = shuffle([...byTag.keys()]);
  }
  const tagCursorRef = useRef(Math.floor(Math.random() * tagCycleRef.current.length));
  const [groupSize, setGroupSize] = useState(currentGroupSize);
  const [group, setGroup] = useState(() => (
    pickGroup(byTag, tagCycleRef.current, tagCursorRef.current, groupSize, [])
  ));
  const [visible, setVisible] = useState(true);
  const [drift, setDrift] = useState({ x: 0, y: 0 });
  const groupSizeRef = useRef(groupSize);

  useEffect(() => {
    const compute = () => {
      setGroupSize(currentGroupSize());
    };
    compute();
    window.addEventListener("resize", compute);
    return () => window.removeEventListener("resize", compute);
  }, []);

  useEffect(() => {
    if (groupSizeRef.current === groupSize) return;
    groupSizeRef.current = groupSize;
    tagCursorRef.current = (tagCursorRef.current + 1) % tagCycleRef.current.length;
    setGroup((current) => (
      pickGroup(byTag, tagCycleRef.current, tagCursorRef.current, groupSize, current)
    ));
  }, [byTag, groupSize]);

  useEffect(() => {
    let swapTimer = 0;
    const interval = groupSize === 1 ? 9000 : 12000;
    const timer = window.setInterval(() => {
      setVisible(false);
      swapTimer = window.setTimeout(() => {
        tagCursorRef.current = (tagCursorRef.current + 1) % tagCycleRef.current.length;
        setGroup((current) => (
          pickGroup(byTag, tagCycleRef.current, tagCursorRef.current, groupSize, current)
        ));
        setVisible(true);
      }, 400);
    }, interval);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(swapTimer);
      setVisible(true);
    };
  }, [byTag, groupSize]);

  useEffect(() => {
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (reducedMotion?.matches) return undefined;

    const timer = window.setInterval(() => {
      setDrift({
        x: (Math.random() - 0.5) * 8,
        y: (Math.random() - 0.5) * 6,
      });
    }, 7000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <section className="wb-quote" aria-live="off">
      <div className={`wb-quote-inner${visible ? " is-on" : ""}`}>
        <div
          className="wb-quote-body"
          style={{ transform: `translate(${drift.x.toFixed(2)}px, ${drift.y.toFixed(2)}px)` }}
        >
          <div className="wb-quote-group" data-quote-group-size={group.length}>
            {group.map(({ quote, quoteIndex }) => {
              const lines = splitQuoteText(quote.text);
              return (
                <article
                  className="wb-quote-copy"
                  data-quote-item
                  data-quote-index={quoteIndex}
                  data-quote-tag={quote.tag}
                  key={quoteIndex}
                >
                  <p className="wb-quote-text" aria-label={`「${quote.text}」`}>
                    {lines.map((line, index) => (
                      <span key={`${quoteIndex}-${index}`}>
                        {index === 0 ? "「" : ""}
                        {line}
                        {index === lines.length - 1 ? "」" : ""}
                      </span>
                    ))}
                  </p>
                  <div className="wb-quote-author">
                    <span className="wb-quote-author-name">{quote.author}</span>
                    <span className="wb-quote-tag">{quote.tag}</span>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
