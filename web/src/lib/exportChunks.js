export const MAX_PER_EXPORT = 100;

export function chunkIds(ids, max = MAX_PER_EXPORT) {
  const limit = Number(max);
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new RangeError("max must be a positive integer");
  }

  const values = Array.from(ids || []);
  const chunks = [];
  for (let index = 0; index < values.length; index += limit) {
    chunks.push(values.slice(index, index + limit));
  }
  return chunks;
}
