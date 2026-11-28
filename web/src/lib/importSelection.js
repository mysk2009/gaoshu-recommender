function textValue(value) {
  if (Array.isArray(value)) {
    return value.map((part) => String(part || "").trim()).filter(Boolean).join("\n");
  }
  return String(value || "").trim();
}

export function questionNotes(item) {
  return (Array.isArray(item?.notes) ? item.notes : [item?.notes])
    .map((note) => String(note || "").trim())
    .filter(Boolean);
}

export function isCompleteQuestion(item) {
  return item?.status !== "reject"
    && Boolean(textValue(item?.stem))
    && Boolean(textValue(item?.answer))
    && Boolean(textValue(item?.solution));
}

export function allImportLines(items = []) {
  return items.map((item) => item.line);
}

export function importableLines(items = []) {
  return items
    .filter((item) => item?.status !== "reject")
    .map((item) => item.line);
}

export function defaultImportLines(items = []) {
  return items
    .filter((item) => item?.status === "pass" && questionNotes(item).length === 0)
    .map((item) => item.line);
}

export function completeImportLines(items = []) {
  return items
    .filter(isCompleteQuestion)
    .map((item) => item.line);
}

export function toggleImportLine(lines = [], line) {
  return lines.includes(line)
    ? lines.filter((value) => value !== line)
    : [...lines, line];
}
