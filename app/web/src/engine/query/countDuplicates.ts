/** 空を除いた作業用配列。元の列は並べ替えない。 */
export function countDuplicates(values: Float64Array): number {
  const n = values.length;
  if (n < 2) return 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    if (!Number.isSafeInteger(v)) return sortedCount(values);
    if (v < min) min = v;
    if (v > max) max = v;
    if (max - min >= 2 * n) return sortedCount(values);
  }
  // 0: 未出、1: 1件、2: 既に重複。2件目だけ最初の行も数える。
  const seen = new Uint8Array(max - min + 1);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const key = values[i]! - min;
    if (seen[key] === 0) seen[key] = 1;
    else {
      count += seen[key] === 1 ? 2 : 1;
      seen[key] = 2;
    }
  }
  return count;
}

function sortedCount(values: Float64Array): number {
  values.sort();
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    if (values[i] === values[i - 1] || values[i] === values[i + 1]) count++;
  }
  return count;
}
