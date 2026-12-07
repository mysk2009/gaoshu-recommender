import { normalizeOptions, optionLetter } from "./options.js";

const CHOICE_TYPES = new Set(["single", "judge", "truefalse"]);
const JUDGE_TYPES = new Set(["judge", "truefalse"]);
const ANSWER_ALIASES = new Map([
  ["正确", "正确"],
  ["对", "正确"],
  ["是", "正确"],
  ["TRUE", "正确"],
  ["T", "正确"],
  ["√", "正确"],
  ["✓", "正确"],
  ["1", "正确"],
  ["错误", "错误"],
  ["错", "错误"],
  ["否", "错误"],
  ["FALSE", "错误"],
  ["F", "错误"],
  ["×", "错误"],
  ["✗", "错误"],
  ["X", "错误"],
  ["0", "错误"],
]);

const compact = (value) => String(value ?? "")
  .trim()
  .replace(/\$/g, "")
  .replace(/\s+/g, "");

export function isChoiceType(type) {
  return CHOICE_TYPES.has(String(type || "").trim().toLowerCase());
}

export function isJudgeType(type) {
  return JUDGE_TYPES.has(String(type || "").trim().toLowerCase());
}

/**
 * Normalize the option key stored in question.answer:
 * "$A$", "a", "A.", " A " -> "A".
 */
export function normalizeChoiceAnswer(value) {
  const text = compact(value);
  const letter = text.match(/^([A-Za-z])(?:[.。、,，:：;；)）])?$/);
  return letter ? letter[1].toUpperCase() : text;
}

function normalizeChoiceText(value) {
  return compact(value).replace(/[.。、,，:：;；]+$/g, "");
}

function truthValue(value) {
  const text = normalizeChoiceText(value);
  return ANSWER_ALIASES.get(text.toUpperCase()) || ANSWER_ALIASES.get(text) || "";
}

export function choiceOptions(question) {
  const options = normalizeOptions(question?.options);
  if (options.length === 0 && isJudgeType(question?.type)) {
    return ["正确", "错误"];
  }
  return options;
}

export function isCorrectChoice(question, selectedIndex) {
  if (!isChoiceType(question?.type)) return false;
  const options = choiceOptions(question);
  if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= options.length) {
    return false;
  }

  const answer = normalizeChoiceAnswer(question.answer);
  const selectedLetter = optionLetter(selectedIndex) || String(selectedIndex + 1);
  if (answer === selectedLetter) return true;

  const selectedOption = options[selectedIndex];
  if (answer && normalizeChoiceText(answer) === normalizeChoiceText(selectedOption)) {
    return true;
  }

  return isJudgeType(question.type)
    && Boolean(truthValue(question.answer))
    && truthValue(question.answer) === truthValue(selectedOption);
}
