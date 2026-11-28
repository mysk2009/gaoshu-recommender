import assert from "node:assert/strict";
import {
  ensureMathDollars,
  isOptionSelected,
  normalizeOptions,
  optionLetter,
  selectionSnapshot,
  splitOptionLabels,
} from "./options.js";

const packed = "A. $x^2$\nB. \\frac{1}{2}\nC. 单调递增\nD. $\\sqrt{x}$";
assert.deepEqual(splitOptionLabels([packed]), [
  "$x^2$",
  "\\frac{1}{2}",
  "单调递增",
  "$\\sqrt{x}$",
]);
assert.deepEqual(splitOptionLabels(["A. one", "B. two", "C. three", "D. four"]), [
  "A. one",
  "B. two",
  "C. three",
  "D. four",
]);
assert.deepEqual(splitOptionLabels(["A. one\nB. two\nC. three"]), [
  "A. one\nB. two\nC. three",
]);
assert.deepEqual(splitOptionLabels(["普通文本\n第二行"]), ["普通文本\n第二行"]);
assert.equal(ensureMathDollars("\\frac{1}{2}"), "$\\frac{1}{2}$");
assert.equal(ensureMathDollars("x^2+y_1"), "$x^2+y_1$");
assert.equal(ensureMathDollars("$x^2$"), "$x^2$");
assert.equal(ensureMathDollars("单调递增"), "单调递增");
assert.deepEqual(normalizeOptions([packed]), [
  "$x^2$",
  "$\\frac{1}{2}$",
  "单调递增",
  "$\\sqrt{x}$",
]);

const identical = ["（见图）", "（见图）", "（见图）", "（见图）"];
assert.deepEqual(selectionSnapshot(identical, 2), {
  selectedIndexes: [2],
  submittedAnswer: "C",
});

const duplicatePair = ["重复项", "重复项", "另一项", "末项"];
assert.deepEqual(selectionSnapshot(duplicatePair, 1), {
  selectedIndexes: [1],
  submittedAnswer: "B",
});

const distinct = ["甲", "乙", "丙", "丁"];
assert.deepEqual(selectionSnapshot(distinct, 2), {
  selectedIndexes: [2],
  submittedAnswer: "C",
});
assert.equal(isOptionSelected(2, 1), false);
assert.equal(optionLetter(3), "D");

console.log("options selfcheck: PASS 15/15");
