/**
 * Rendering fallbacks for legacy/malformed option cells. These functions are
 * deliberately side-effect free so they can also be exercised without React.
 */

const LABEL_LINE_RE = /(^|\r?\n)\s*([A-Da-d])\s*[.．、:：]\s*/g;
const LATEX_HINT_RE = /\\[A-Za-z]+|(^|[^\\])[\^_]/;

export function splitOptionLabels(options) {
  const items = Array.isArray(options) ? options.map((value) => String(value ?? "")) : [];
  if (items.length !== 1 || !/[\r\n]/.test(items[0])) return items;

  const source = items[0];
  const markers = [];
  let match;
  LABEL_LINE_RE.lastIndex = 0;
  while ((match = LABEL_LINE_RE.exec(source)) !== null) {
    markers.push({
      label: match[2].toUpperCase(),
      index: match.index,
      contentStart: match.index + match[0].length,
    });
  }

  if (markers.length !== 4 || markers.map(({ label }) => label).join("") !== "ABCD") {
    return items;
  }

  const parts = markers.map((marker, index) => {
    const end = index + 1 < markers.length ? markers[index + 1].index : source.length;
    return source.slice(marker.contentStart, end).trim();
  });
  return parts.every(Boolean) ? parts : items;
}

export function ensureMathDollars(value) {
  const text = String(value ?? "");
  if (!text.trim() || text.includes("$")) return text;
  return LATEX_HINT_RE.test(text) ? `$${text}$` : text;
}

export function normalizeOptions(options) {
  return splitOptionLabels(options).map(ensureMathDollars);
}

export function optionLetter(index) {
  return Number.isInteger(index) && index >= 0 && index < 4 ? "ABCD"[index] : "";
}

export function isOptionSelected(selectedIndex, index) {
  return Number.isInteger(selectedIndex) && selectedIndex === index;
}

export function selectionSnapshot(options, selectedIndex) {
  const items = Array.isArray(options) ? options : [];
  return {
    selectedIndexes: items
      .map((_value, index) => index)
      .filter((index) => isOptionSelected(selectedIndex, index)),
    submittedAnswer: optionLetter(selectedIndex),
  };
}
