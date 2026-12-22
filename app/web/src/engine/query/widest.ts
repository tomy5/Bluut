// 列の幅を列名と値に合わせるとき（GridView.fitWidth）に測る値を選ぶ。
//
// 文字の幅は画面側の Canvas でしか正しく測れない。すべての行の文字を画面に送ると重いので、
// Worker でおおよその幅を見積もり、広そうな値だけを返す（画面側が、その中からいちばん広いものを測って決める）。
// 隠れている行（絞り込み中）も含めて、すべての行を見る。絞り込みをやめても幅が足りるように。

import { formatValue, type CellRaw } from "../types/values";
import type { EditedWidthSamples, TableInfo } from "../../shared/protocol";
import type { Table, TableColumn } from "../store/table";

/** 返す値の数。見積もりの誤差で本当にいちばん広い値を落とさないように、いくつか返す */
export const WIDEST_COUNT = 50;

/** 長文をすべて画面に送らずに幅を見積もるため、先頭から調べる文字数を制限する */
const LOOK_LENGTH = 200;

/** 全角の字（等幅のフォントで、英数字より幅が広いもの） */
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

/** 文字のおおよその幅（全角の字を 1 とする）。どの文字も、UTF-16 の1単位あたり 1 を超えない */
export function roughWidth(text: string): number {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // 絵文字などの2単位の文字は、合わせて 2 と広めに見る
    width += code < 0x1100 ? 0.6 : (code >= 0xd800 && code <= 0xdfff) || WIDE.test(text[i]!) ? 1 : 0.6;
  }
  return width;
}

/** おおよその幅が広い順に、違う値を WIDEST_COUNT 個まで残す */
class Widest {
  private readonly kept = new Map<string, number>();
  private narrowest = 0;

  add(value: string): void {
    const text = value.length > LOOK_LENGTH ? value.slice(0, LOOK_LENGTH) : value;
    // 1単位あたりの幅は 1 までなので、長さが足りなければ数えずに飛ばす
    if (text.length <= this.narrowest || this.kept.has(text)) return;
    const width = roughWidth(text);
    if (width <= this.narrowest) return;
    this.kept.set(text, width);
    if (this.kept.size > WIDEST_COUNT) {
      let drop = "";
      let least = Infinity;
      let next = Infinity;
      for (const [t, w] of this.kept) {
        if (w < least) {
          next = least;
          least = w;
          drop = t;
        } else if (w < next) next = w;
      }
      this.kept.delete(drop);
      this.narrowest = next;
    }
  }

  list(): string[] {
    return [...this.kept].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }
}

// 幅だけを変更した後も、値・行順・表示書式が同じなら候補を使い回せる。
type Samples = {
  data: TableColumn["data"];
  version: number;
  order: number;
  format: TableColumn["meta"]["format"];
  options: TableColumn["meta"]["options"];
  type: TableColumn["meta"]["type"];
  texts: string[];
};
const samples = new WeakMap<Table, WeakMap<TableColumn, Samples>>();

/** 列の中で、見た目の幅が広そうな値（表示用の文字）。空なら値がない。真偽値はチェックの絵なので、いつも空 */
export function widestTexts(table: Table, column: TableColumn): string[] {
  const { data, meta: { format, options, type } } = column;
  let cache = samples.get(table);
  if (!cache) {
    cache = new WeakMap();
    samples.set(table, cache);
  }
  const last = cache.get(column);
  if (last && last.data === data && last.version === data.version && last.order === table.orderVersion &&
      last.format === format && last.options === options && last.type === type) return last.texts.slice();
  const texts = measureCandidates(table, column);
  cache.set(column, { data, version: data.version, order: table.orderVersion, format, options, type, texts });
  return texts.slice();
}

function measureCandidates(table: Table, column: TableColumn): string[] {
  const { meta, data } = column;
  if (meta.type === "boolean") return [];
  const widest = new Widest();
  if (meta.type === "text") {
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.slot(r);
      if (!data.isNull(slot)) widest.add(data.get(slot) as string);
    }
    return widest.list();
  }
  if (meta.type === "choice") {
    const used = new Set<CellRaw>();
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.slot(r);
      if (!data.isNull(slot)) used.add(data.get(slot));
    }
    for (const id of used) widest.add(formatValue(meta, id));
    return widest.list();
  }
  // 数・通貨・日付・日時：小数の桁数も日付の形も列でそろうので、幅が広いのは端の値のどれかになる。
  // 指数の形では 0 に近い値ほど指数の桁が増えるので、正と負それぞれの 0 に近い値も見る
  let max = -Infinity;
  let min = Infinity;
  let smallPositive = Infinity;
  let smallNegative = -Infinity;
  for (let r = 0; r < table.rowCount; r++) {
    const slot = table.slot(r);
    if (data.isNull(slot)) continue;
    const v = data.get(slot) as number;
    if (v > max) max = v;
    if (v < min) min = v;
    if (v > 0 && v < smallPositive) smallPositive = v;
    if (v < 0 && v > smallNegative) smallNegative = v;
  }
  const decimals = table.autoDecimals(column);
  const exponent = meta.type === "number" ? table.autoExponent(column) : undefined;
  for (const v of [max, min, smallPositive, smallNegative]) {
    if (Number.isFinite(v)) widest.add(formatValue(meta, v, decimals, exponent));
  }
  return widest.list();
}

type WidthState = {
  data: TableColumn["data"];
  version: number;
  length: number;
  name: string;
  populated: boolean;
  manual: boolean;
  pending: boolean;
};

/** 初回は保存した幅を使う。編集後は画面で測り終えるまで対象列を次の応答にも含める。 */
export class EditedWidths {
  private readonly states = new WeakMap<TableColumn, WidthState>();
  private readonly revisions = new WeakMap<Table, number>();
  private readonly rows = new WeakMap<Table, number>();

  track(table: Table, info: TableInfo, fitInitial = false): EditedWidthSamples["columns"] {
    const columns: EditedWidthSamples["columns"] = [];
    const rows = this.rows.get(table);
    this.rows.set(table, table.rowCount);
    this.revisions.set(table, info.revision);
    for (const [i, column] of table.columns.entries()) {
      const { data, meta } = column;
      const prior = this.states.get(column);
      const populated = info.columnHasValues[i]!;
      // 行を足すと全列の ensureLength が版番号を1増やす。空値が増えただけの列は測り直さない。
      const onlyExtended = prior && prior.data === data && rows !== undefined && rows < table.rowCount &&
        data.length - prior.length === table.rowCount - rows && data.version === prior.version + 1;
      const changed = prior
        ? prior.name !== meta.name || (!onlyExtended && (populated || prior.populated) &&
          (prior.data !== data || prior.version !== data.version || rows !== table.rowCount))
        : fitInitial || (rows !== undefined && populated);
      const manual = prior?.manual ?? false;
      const pending = !manual && (changed || !!prior?.pending);
      this.states.set(column, { data, version: data.version, length: data.length, name: meta.name, populated, manual, pending });
      if (pending) columns.push({ index: i, texts: widestTexts(table, column) });
    }
    return columns;
  }

  /** ドラッグで固定し、明示的に幅を合わせると自動調整に戻す。 */
  setManual(table: Table, id: string, manual: boolean): void {
    const column = table.columns[table.columnIndex(id)];
    const state = column && this.states.get(column);
    if (state) {
      state.manual = manual;
      state.pending = false;
    }
  }

  /** 測っている間にさらに編集された場合や、別のブックに切り替わった場合は反映しない。 */
  accept(table: Table, revision: number): boolean {
    if (this.revisions.get(table) !== revision) return false;
    for (const column of table.columns) this.states.get(column)!.pending = false;
    return true;
  }
}
