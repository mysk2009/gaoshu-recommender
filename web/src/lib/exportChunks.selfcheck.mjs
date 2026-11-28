import assert from "node:assert/strict";
import { MAX_PER_EXPORT, chunkIds } from "./exportChunks.js";

assert.deepEqual(chunkIds([]), []);

assert.deepEqual(chunkIds([7]), [[7]]);

const exactlyHundred = Array.from({ length: 100 }, (_, i) => i + 1);
assert.deepEqual(chunkIds(exactlyHundred), [exactlyHundred]);

const hundredAndOne = Array.from({ length: 101 }, (_, i) => i + 1);
assert.deepEqual(chunkIds(hundredAndOne), [
  hundredAndOne.slice(0, 100),
  hundredAndOne.slice(100),
]);

const twoHundredFifty = Array.from({ length: 250 }, (_, i) => i + 1);
assert.deepEqual(chunkIds(twoHundredFifty).map((chunk) => chunk.length), [100, 100, 50]);

const ordered = ["q-1", "q-2", "q-3", "q-4", "q-5"];
assert.deepEqual(chunkIds(ordered, 2).flat(), ordered);

assert.ok(chunkIds(twoHundredFifty).every((chunk) => chunk.length <= MAX_PER_EXPORT));

console.log("exportChunks selfcheck: PASS 7/7");
