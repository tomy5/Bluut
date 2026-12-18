import type { SortPositions, SortRun } from "../../shared/protocol";

// 連続した一部分だけを並べ替える。入力は転送用の写し。空は +Infinity、降順なら符号を反転済み。
export function sortRun(values: SortRun): SortPositions {
  const n = values.length;
  let order = new Uint32Array(n);
  let out = new Uint32Array(n);
  // IEEE 754 のビット列を符号なし整数として比較できる形にする。
  // 正は符号ビットのみ、負は全ビットを反転。±0 は同順位にそろえる。
  const bits = new Uint16Array(values.buffer, values.byteOffset, n * 4);
  const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  for (let i = 0; i < n; i++) {
    order[i] = i;
    const start = 4 * i;
    if (values[i] === 0) values[i] = 0;
    if (values[i]! < 0) {
      for (let j = start; j < start + 4; j++) bits[j]! ^= 0xffff;
    } else bits[start + (little ? 3 : 0)]! ^= 0x8000;
  }

  // 下位16ビットから順に安定な計数ソートを繰り返す。
  const next = new Uint32Array(65536);
  for (let pass = 0; pass < 4; pass++) {
    const offset = little ? pass : 3 - pass;
    next.fill(0);
    for (let i = offset; i < bits.length; i += 4) next[bits[i]!]!++;
    for (let j = 0, pos = 0; j < next.length; j++) {
      const count = next[j]!;
      next[j] = pos;
      pos += count;
    }
    for (let i = 0; i < n; i++) {
      const index = order[i]!;
      const digit = bits[4 * index + offset]!;
      out[next[digit]!] = index;
      next[digit]!++;
    }
    [order, out] = [out, order];
  }
  return order;
}

/** 先の区間を優先して同順位の行を元の順に保つ。 */
export function mergeRuns(values: Float64Array, left: Uint32Array, right: Uint32Array): Uint32Array {
  const positions = new Uint32Array(left.length + right.length);
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const a = left[i]!;
    const b = right[j]!;
    positions[i + j] = values[a]! <= values[b]! ? left[i++]! : right[j++]!;
  }
  positions.set(i < left.length ? left.subarray(i) : right.subarray(j), i + j);
  return positions;
}
