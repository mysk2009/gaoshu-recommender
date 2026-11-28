import React, { useEffect, useId, useRef, useState } from "react";

const KP_RESULT_LIMIT = 20;

function searchText(value) {
  return Array.from(String(value || "").toLocaleLowerCase("zh-CN"))
    .filter((char) => !/\s/u.test(char))
    .join("");
}

function searchableOption(value) {
  const sourceChars = Array.from(String(value || ""));
  const normalizedChars = [];
  const sourceIndexes = [];
  sourceChars.forEach((char, sourceIndex) => {
    if (/\s/u.test(char)) return;
    Array.from(char.toLocaleLowerCase("zh-CN")).forEach((normalizedChar) => {
      normalizedChars.push(normalizedChar);
      sourceIndexes.push(sourceIndex);
    });
  });
  return { text: normalizedChars.join(""), chars: normalizedChars, sourceIndexes };
}

function contiguousMatchIndexes(haystack, needle) {
  if (!needle.length) return [];
  const lastStart = haystack.length - needle.length;
  for (let start = 0; start <= lastStart; start += 1) {
    if (needle.every((char, offset) => haystack[start + offset] === char)) {
      return Array.from({ length: needle.length }, (_, offset) => start + offset);
    }
  }
  return null;
}

function subsequenceMatchIndexes(needle, haystack) {
  if (!needle.length) return [];
  let cursor = 0;
  const positions = [];
  for (let index = 0; index < haystack.length; index += 1) {
    if (haystack[index] !== needle[cursor]) continue;
    positions.push(index);
    cursor += 1;
    if (cursor >= needle.length) return positions;
  }
  return null;
}

function commonMatchIndexes(haystack, needle) {
  const table = Array.from(
    { length: haystack.length + 1 },
    () => Array(needle.length + 1).fill(0),
  );
  for (let row = haystack.length - 1; row >= 0; row -= 1) {
    for (let column = needle.length - 1; column >= 0; column -= 1) {
      table[row][column] = haystack[row] === needle[column]
        ? table[row + 1][column + 1] + 1
        : Math.max(table[row + 1][column], table[row][column + 1]);
    }
  }
  const positions = [];
  let row = 0;
  let column = 0;
  while (row < haystack.length && column < needle.length) {
    if (haystack[row] === needle[column]) {
      positions.push(row);
      row += 1;
      column += 1;
    } else if (table[row + 1][column] >= table[row][column + 1]) {
      row += 1;
    } else {
      column += 1;
    }
  }
  return positions;
}

function editDistance(left, right) {
  const a = Array.from(left);
  const b = Array.from(right);
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= b.length; column += 1) {
      const substitution = previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1);
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        substitution,
      );
    }
    previous = current;
  }
  return previous[b.length];
}

function matchKnowledgePoint(option, query) {
  const source = searchableOption(option);
  const needle = Array.from(searchText(query));
  if (!needle.length) return null;

  if (source.text === needle.join("")) {
    return { rank: 0, positions: source.sourceIndexes };
  }
  if (needle.every((char, index) => source.chars[index] === char)) {
    return { rank: 1, positions: source.sourceIndexes.slice(0, needle.length) };
  }
  const contiguous = contiguousMatchIndexes(source.chars, needle);
  if (contiguous) {
    return {
      rank: 2,
      positions: contiguous.map((index) => source.sourceIndexes[index]),
    };
  }
  const subsequence = subsequenceMatchIndexes(needle, source.chars);
  if (subsequence) {
    return {
      rank: 3,
      positions: subsequence.map((index) => source.sourceIndexes[index]),
    };
  }
  if (needle.length >= 3 && editDistance(needle, source.chars) <= 2) {
    return {
      rank: 4,
      positions: commonMatchIndexes(source.chars, needle)
        .map((index) => source.sourceIndexes[index]),
    };
  }
  return null;
}

export function searchKnowledgePoints(options, query) {
  if (!searchText(query)) {
    const browsable = options.slice(0, KP_RESULT_LIMIT).map((option, index) => ({
      option,
      index,
      rank: 0,
      positions: [],
    }));
    return { items: browsable, total: options.length };
  }
  const matches = [];
  options.forEach((option, index) => {
    const match = matchKnowledgePoint(option, query);
    if (match) matches.push({ option, index, ...match });
  });
  matches.sort((left, right) => (
    left.rank - right.rank
    || Array.from(String(left.option)).length - Array.from(String(right.option)).length
    || left.index - right.index
  ));
  return {
    items: matches.slice(0, KP_RESULT_LIMIT),
    total: matches.length,
  };
}

function HighlightedKnowledgePoint({ value, positions }) {
  const highlighted = new Set(positions || []);
  const chars = Array.from(String(value || ""));
  const parts = [];
  chars.forEach((char, index) => {
    const mark = highlighted.has(index);
    const previous = parts[parts.length - 1];
    if (previous && previous.mark === mark) {
      previous.text += char;
      return;
    }
    parts.push({ mark, text: char });
  });
  return parts.map((part, index) => (
    part.mark
      ? <mark key={index}>{part.text}</mark>
      : <React.Fragment key={index}>{part.text}</React.Fragment>
  ));
}

export default function KpCombobox({
  value,
  options,
  disabled,
  title,
  selectionVersion = 0,
  onChange,
}) {
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const lastValueRef = useRef(value);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const result = searchKnowledgePoints(options, query);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  useEffect(() => {
    if (lastValueRef.current === value) return;
    lastValueRef.current = value;
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    inputRef.current?.blur();
  }, [value]);

  useEffect(() => {
    if (!selectionVersion) return;
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    inputRef.current?.blur();
  }, [selectionVersion]);

  useEffect(() => {
    if (activeIndex < result.items.length) return;
    setActiveIndex(Math.max(0, result.items.length - 1));
  }, [activeIndex, result.items.length]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  const openMenu = () => {
    if (disabled || open) return;
    setOpen(true);
    setQuery("");
    setActiveIndex(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const choose = (nextValue) => {
    onChange(nextValue);
    setOpen(false);
    setQuery("");
  };

  const onKeyDown = (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      setActiveIndex((index) => Math.min(index + 1, Math.max(0, result.items.length - 1)));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      setActiveIndex((index) => Math.max(0, index - 1));
      return;
    }
    if (event.key === "Enter") {
      if (!open) {
        event.preventDefault();
        openMenu();
        return;
      }
      if (result.items[activeIndex]) {
        event.preventDefault();
        choose(result.items[activeIndex].option);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      setQuery("");
      inputRef.current?.blur();
    }
  };

  return (
    <div className="import-kp-combobox" ref={rootRef}>
      <div className="import-kp-combobox-control">
        <input
          ref={inputRef}
          className="input import-kp-select"
          value={open ? query : (value || "")}
          placeholder={open ? "搜索知识点" : "待打标"}
          disabled={disabled}
          title={value || title}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          onFocus={openMenu}
          onClick={openMenu}
          onChange={(event) => {
            setOpen(true);
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        {value && !disabled && (
          <button
            type="button"
            className="import-kp-clear"
            aria-label={`清空知识点 ${value}`}
            title="清空，进入待打标"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose("")}
          >
            ×
          </button>
        )}
      </div>
      {open && (
        <div className="import-kp-options" role="listbox" id={listId}>
          {result.items.length > 0 ? result.items.map((entry, index) => (
            <button
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={`import-kp-option${index === activeIndex ? " is-active" : ""}`}
              key={entry.option}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(entry.option)}
            >
              <HighlightedKnowledgePoint value={entry.option} positions={entry.positions} />
            </button>
          )) : (
            <div className="import-kp-empty">
              没有匹配的知识点，可清空后手工输入或新增
            </div>
          )}
          {result.total > KP_RESULT_LIMIT && (
            <div className="import-kp-more">
              共 {result.total} 项，继续输入缩小范围
            </div>
          )}
        </div>
      )}
    </div>
  );
}
