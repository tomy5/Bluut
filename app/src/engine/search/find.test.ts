import { describe, expect, it } from "vitest";
import type { SearchHits, SearchTask } from "../../shared/protocol";
import { searchBlock } from "./searchBlock";
import { meta, testTable } from "../../../tests/unit/engine/table";
import type { ColumnMeta } from "../../shared/schema";
import { createColumn, type TextColumn } from "../store/column";
import { Table } from "../store/table";
import { Workbook } from "../workbook";
import { BLOCK_ROWS, cellEditText, findInTable, ReplaceLimitError, replacementsInTable, SearchTimeoutError, tableStamp, type JobControl } from "./find";
import { LocalRunner, WorkerRunner, type RunnerRequest, type RunnerResponse } from "./runner";

/** 商品（文字）・金額（通貨）・状態（選択肢）・済（真偽値）・日付の5列 */
function sales(): Table {
  const options = [
    { id: 1, label: "未着手", color: "gray" as const },
    { id: 2, label: "完了", color: "green" as const },
  ];
  return testTable("t1", "売上", [
    [meta("c1", "商品", "text"), ["りんごＡ", "みかん", null, "Apple"]],
    [meta("c2", "金額", "currency"), [1200, 300, 1200.5, null]],
    [meta("c3", "状態", "choice", { options }), [1, 2, 2, null]],
    [meta("c4", "済", "boolean"), [1, 0, null, 1]],
    [meta("c5", "日付", "date"), [20_428, null, null, 20_429]],
  ]);
}

const control = (overrides: Partial<JobControl> = {}): JobControl => ({
  shouldStop: () => false,
  pause: () => Promise.resolve(),
  ...overrides,
});

async function find(table: Table, query: string, regex = false) {
  const r = await findInTable(table, { query, regex }, new LocalRunner(), control());
  return r && { cells: Array.from(r.rows, (row, i) => [row, r.cols[i]]), total: r.total, capped: r.capped };
}

describe("findInTable", () => {
  it("編集用の文字で、行の順・同じ行では列の順に探す。空のセルは探さない", async () => {
    const t = sales();
    // 金額は 1200（区切りや記号のない形）で見つかる。日付は 2025-12-06 の形
    expect((await find(t, "1200"))!.cells).toEqual([[0, 1], [2, 1]]);
    expect((await find(t, "2025-12"))!.cells).toEqual([[0, 4], [3, 4]]);
  });

  it("選択肢は名前で、真偽値は TRUE / FALSE で探す。大文字・小文字と全角・半角は区別しない", async () => {
    const t = sales();
    expect((await find(t, "完了"))!.cells).toEqual([[1, 2], [2, 2]]);
    expect((await find(t, "true"))!.cells).toEqual([[0, 3], [3, 3]]);
    expect((await find(t, "a"))!.cells).toEqual([[0, 0], [1, 3], [3, 0]]);
  });

  it("ファイル由来の5桁の年は日付と日時のどちらでも検索対象に残す", async () => {
    const ms = Date.UTC(10000, 0, 1);
    const table = testTable("t1", "一覧", [
      [meta("c1", "日付", "date"), [ms / 86_400_000]],
      [meta("c2", "日時", "datetime"), [ms]],
    ]);
    expect((await find(table, "10000"))!.cells).toEqual([[0, 0], [0, 1]]);
  });

  it("長い数字は編集用の文字に合わせ、小数・負数・％・全角や日付の年も探せる", async () => {
    const percent = meta("c2", "率", "number");
    percent.format.percent = true;
    const t = testTable("t1", "一覧", [
      [meta("c1", "値", "number"), [99, -100, 0.1001, null]],
      [percent, [1, 0, null, 0]],
      [meta("c3", "日付", "date"), [20_428, null, null, null]],
    ]);
    expect((await find(t, "１００"))!.cells).toEqual([[0, 1], [1, 0], [2, 0]]);
    expect((await find(t, "2025"))!.cells).toEqual([[0, 2]]);
    expect((await find(t, "20251"))!.cells).toEqual([]);
    expect((await find(t, "2025-12-06"))!.cells).toEqual([[0, 2]]);
    const edits = await replacementsInTable(t, { query: "100", regex: false }, "50", new LocalRunner(), control());
    expect(edits?.map((e) => e.text)).toEqual(["-50", "0.501", "50%"]);
  });

  it("同じ検索語で一致方法を変えると数値・全角の文字の検索と置換に反映する", async () => {
    const t = testTable("t", "表", [
      [meta("a", "数値", "number"), [12, 123, 312, 3123]],
      [meta("b", "文字", "text"), ["１２", "１２３", "３１２", "３１２３"]],
    ]);
    const runner = new LocalRunner();
    for (const [matchMode, rows] of [
      ["contains", [0, 1, 2, 3]], ["prefix", [0, 1]], ["suffix", [0, 2]], ["exact", [0]],
    ] as const) {
      const options = { query: "１２", regex: false, matchMode };
      const result = await findInTable(t, options, runner, control());
      expect(Array.from(result!.rows)).toEqual(rows.flatMap(row => [row, row]));
      const edits = await replacementsInTable(t, options, "9", runner, control());
      expect(edits?.length).toBe(rows.length * 2);
    }
  });

  it("並べ替えたあとの表示順で探す", async () => {
    const t = sales();
    t.setOrder(Uint32Array.from([3, 2, 1, 0]));
    expect((await find(t, "1200"))!.cells).toEqual([[1, 1], [3, 1]]);
  });

  it("正規表現で探す。^ $ は値の始めと終わり", async () => {
    expect((await find(sales(), "^\\d+$", true))!.cells).toEqual([[0, 1], [1, 1]]);
  });

  it("上限に届いたら探すのをやめ、capped を返す", async () => {
    const r = await findInTable(sales(), { query: "e", regex: false }, new LocalRunner(), control(), 2);
    expect([r!.total, r!.capped]).toEqual([2, true]);
  });

  it("shouldStop が true になったら、途中でやめて null を返す", async () => {
    let calls = 0;
    const r = await findInTable(sales(), { query: "1", regex: false }, new LocalRunner(), control({ shouldStop: () => ++calls > 1 }));
    expect(r).toBeNull();
  });

  it("辞書化していない長いテキストの列や、何ブロックもある表でも、行の順に探す", async () => {
    const t = new Table("t1", "大きい表");
    const data = createColumn("text") as TextColumn;
    const n = BLOCK_ROWS * 2 + 10;
    for (let i = 0; i < n; i++) data.push(`id-${i}`);
    // 違う値が多い列は、辞書化をやめて文字列の配列で持つ
    expect(data.encoding).toBe("plain");
    t.columns.push({ meta: meta("c1", "ID", "text"), data });
    t.resetOrder(n);
    const r = await findInTable(t, { query: "id-3276[89]$", regex: true }, new LocalRunner(), control());
    expect(Array.from(r!.rows)).toEqual([32768, 32769]);
  });
});

describe("findInTable の起点（最初の1件を先に知らせる）", () => {
  /** ID 列だけの、何ブロックもある表。hit の行だけ「当たり」 */
  function big(hitRows: number[]): Table {
    const t = new Table("t1", "大きい表");
    const data = createColumn("text") as TextColumn;
    const n = BLOCK_ROWS * 3;
    const hits = new Set(hitRows);
    for (let i = 0; i < n; i++) data.push(hits.has(i) ? `当たり${i}` : `id-${i}`);
    t.columns.push({ meta: meta("c1", "ID", "text"), data });
    t.resetOrder(n);
    return t;
  }

  async function first(t: Table, query: string, from: { row: number; col: number; after?: boolean }) {
    const sent: { row: number; col: number }[] = [];
    const r = await findInTable(t, { query, regex: false }, new LocalRunner(), control(), undefined, { ...from, onFirst: (cell) => sent.push(cell) });
    return { sent, rows: Array.from(r!.rows) };
  }

  it("起点から下で最初に当たったセルを1回だけ知らせる。結果はいつもどおり上の行から", async () => {
    const r = await first(big([5, BLOCK_ROWS + 3, BLOCK_ROWS * 2 + 7]), "当たり", { row: BLOCK_ROWS, col: 0 });
    expect(r.sent).toEqual([{ row: BLOCK_ROWS + 3, col: 0 }]);
    expect(r.rows).toEqual([5, BLOCK_ROWS + 3, BLOCK_ROWS * 2 + 7]);
  });

  it("after なら起点のセルは含めない。下になければ上に戻って最初のセル", async () => {
    const t = big([5, BLOCK_ROWS + 3]);
    expect((await first(t, "当たり", { row: BLOCK_ROWS + 3, col: 0, after: true })).sent).toEqual([{ row: 5, col: 0 }]);
    expect((await first(t, "当たり", { row: BLOCK_ROWS + 3, col: 0 })).sent).toEqual([{ row: BLOCK_ROWS + 3, col: 0 }]);
    // 起点と同じかたまりの、起点より前にしかないとき
    expect((await first(big([2]), "当たり", { row: 10, col: 0 })).sent).toEqual([{ row: 2, col: 0 }]);
  });

  it("見つからなければ知らせない", async () => {
    expect((await first(big([]), "当たり", { row: 0, col: 0 })).sent).toEqual([]);
  });

  it("上限を超えて途中で止めても、結果は上の行から上限まで", async () => {
    const rows = [1, 2, BLOCK_ROWS * 2 + 1, BLOCK_ROWS * 2 + 2, BLOCK_ROWS * 2 + 3];
    const sent: { row: number; col: number }[] = [];
    const r = await findInTable(big(rows), { query: "当たり", regex: false }, new LocalRunner(), control(), 3, { row: BLOCK_ROWS * 2, col: 0, onFirst: (c) => sent.push(c) });
    expect(sent).toEqual([{ row: BLOCK_ROWS * 2 + 1, col: 0 }]);
    expect([Array.from(r!.rows), r!.capped]).toEqual([[1, 2, BLOCK_ROWS * 2 + 1], true]);
  });
});

describe("findInTable の数値・日付の列", () => {
  it("数値・日付の列に出てこない字を探すときは、その列を飛ばす（結果は変わらない）", async () => {
    const t = sales();
    expect((await find(t, "りんご"))!.cells).toEqual([[0, 0]]);
    expect((await find(t, "1200."))!.cells).toEqual([[2, 1]]);
    expect((await find(t, "12-0"))!.cells).toEqual([[0, 4], [3, 4]]);
  });

  it("表示からそのまま写した形（1,200・¥1,200・2026/12/06）でも当たる", async () => {
    const t = sales();
    expect((await find(t, "1,200"))!.cells).toEqual([[0, 1], [2, 1]]);
    expect((await find(t, "¥1,200"))!.cells).toEqual([[0, 1], [2, 1]]);
    expect((await find(t, "￥１，２００"))!.cells).toEqual([[0, 1], [2, 1]]);
    const day = cellEditText(t, 0, 4)!;
    expect((await find(t, day.replaceAll("-", "/")))!.cells).toEqual([[0, 4]]);
    // 記号だけの探す文字では、数値・日付の列は探さない
    expect((await find(t, "¥"))!.cells).toEqual([]);
    // すべて置換も同じ形で当たる
    const edits = await replacementsInTable(t, { query: "1,200", regex: false }, "1500", new LocalRunner(), control());
    expect(edits).toEqual([
      { col: 1, row: 0, text: "1500" },
      { col: 1, row: 2, text: "1500.5" },
    ]);
  });

  it("日付・日時の列は、編集用の文字と同じ形で探す", async () => {
    const t = new Table("t1", "日時");
    const specs: [ColumnMeta, (number | null)[]][] = [
      [meta("c1", "日付", "date"), [20_428, 0, -1, null]],
      [meta("c2", "日時", "datetime"), [20_428 * 86_400 + 9 * 3_600 + 30 * 60, 20_428 * 86_400 + 15, -1, null]],
    ];
    for (const [m, values] of specs) {
      const data = createColumn(m.type);
      values.forEach((v) => data.push(v));
      t.columns.push({ meta: m, data });
    }
    t.resetOrder(4);
    for (let row = 0; row < 3; row++)
      for (let col = 0; col < 2; col++) {
        const text = cellEditText(t, row, col)!;
        expect((await find(t, text))!.cells, text).toContainEqual([row, col]);
      }
  });
});

describe("tableStamp", () => {
  it("値・行の順・列が変わったら false", () => {
    const t = sales();
    const same = tableStamp(t);
    expect(same()).toBe(true);
    t.columns[0]!.data.set(0, "x");
    expect(same()).toBe(false);
    const again = tableStamp(t);
    t.setOrder(Uint32Array.from([1, 0, 2, 3]));
    expect(again()).toBe(false);
  });
});

describe("replacementsInTable と Workbook.applyReplacements", () => {
  it("当たる所を置き換えた文字を作り、型に合うものだけを書く。1回の「元に戻す」で全部戻る", async () => {
    const wb = new Workbook(() => ({ currentYear: 2026 }));
    const t = sales();
    wb.addTable(t);
    const edits = await replacementsInTable(t, { query: "1200", regex: false }, "1500", new LocalRunner(), control());
    expect(edits).toEqual([
      { col: 1, row: 0, text: "1500" },
      { col: 1, row: 2, text: "1500.5" },
    ]);
    const r = wb.applyReplacements("t1", edits!, "すべて置換");
    expect(r).toEqual({ applied: 2, rejected: 0, firstError: null, tooLong: 0, firstTooLong: null });
    expect(t.readRows(0, 4)[1]).toEqual(["¥1,500", "¥300", "¥1,501", ""]);
    expect(wb.history.undoLabel).toBe("すべて置換");
    wb.undo();
    expect(t.readRows(0, 4)[1]).toEqual(["¥1,200", "¥300", "¥1,201", ""]);
  });

  it("型に合わない文字と、選択肢にない文字は書かずに数える", async () => {
    const wb = new Workbook(() => ({ currentYear: 2026 }));
    const t = sales();
    wb.addTable(t);
    const money = await replacementsInTable(t, { query: "300", regex: false }, "三百", new LocalRunner(), control());
    expect(wb.applyReplacements("t1", money!, "すべて置換")).toMatchObject({ applied: 0, rejected: 1 });
    const status = await replacementsInTable(t, { query: "完了", regex: false }, "済み", new LocalRunner(), control());
    expect(status).toHaveLength(2);
    const r = wb.applyReplacements("t1", status!, "すべて置換");
    expect(r.rejected).toBe(2);
    expect(r.firstError).toMatch(/^2行目の「状態」：/);
    // 選択肢の中の名前になら置き換えられる
    const ok = await replacementsInTable(t, { query: "完了", regex: false }, "未着手", new LocalRunner(), control());
    expect(wb.applyReplacements("t1", ok!, "すべて置換").applied).toBe(2);
  });

  it("置き換えるセルが上限を超えたら、作るのをやめて理由を返す", async () => {
    const t = sales();
    // 金額の 1200 と 1200.5、日付の2つ＝ "2" を含むセルは上限 2 を超える
    await expect(replacementsInTable(t, { query: "2", regex: false }, "9", new LocalRunner(), control(), 2)).rejects.toBeInstanceOf(ReplaceLimitError);
    await expect(replacementsInTable(t, { query: "2", regex: false }, "9", new LocalRunner(), control(), 2)).rejects.toThrow("置き換えるセルが2を超えるため");
    // 状態（選択肢）の列でも数える
    await expect(replacementsInTable(t, { query: "完了", regex: false }, "未着手", new LocalRunner(), control(), 1)).rejects.toBeInstanceOf(ReplaceLimitError);
    expect(await replacementsInTable(t, { query: "完了", regex: false }, "未着手", new LocalRunner(), control(), 2)).toHaveLength(2);
  });

  it("正規表現の $1 で、テキストの列の値を組み替える。変わらないセルは含めない", async () => {
    const t = sales();
    const edits = await replacementsInTable(t, { query: "^(\\w+)$", regex: true }, "[$1]", new LocalRunner(), control());
    expect(edits).toContainEqual({ col: 0, row: 3, text: "[Apple]" });
    const same = await replacementsInTable(t, { query: "みかん", regex: false }, "みかん", new LocalRunner(), control());
    expect(same).toEqual([]);
  });
});

describe("cellEditText", () => {
  it("編集用の文字。空のセルと表の外は null", () => {
    const t = sales();
    expect(cellEditText(t, 0, 1)).toBe("1200");
    expect(cellEditText(t, 2, 0)).toBeNull();
    expect(cellEditText(t, 9, 0)).toBeNull();
  });
});

/** 検索用の Worker の代わり。respond が false なら返事をしない（重い正規表現のつもり） */
class FakeWorker {
  terminated = false;
  private listener: ((e: MessageEvent<RunnerResponse>) => void) | null = null;
  constructor(private readonly respond: boolean) {}
  addEventListener(type: string, listener: (e: MessageEvent<RunnerResponse>) => void) {
    if (type === "message") this.listener = listener;
  }
  postMessage(request: RunnerRequest) {
    if (!this.respond) return;
    const hits = Uint8Array.from(request.texts, (t) => (t.includes(request.options.query) ? 1 : 0));
    queueMicrotask(() => this.listener?.({ data: { id: request.id, ok: true, hits } } as MessageEvent<RunnerResponse>));
  }
  terminate() {
    this.terminated = true;
  }
}

describe("WorkerRunner", () => {
  it("検索用の Worker の返事を返す", async () => {
    const runner = new WorkerRunner(() => new FakeWorker(true) as unknown as Worker);
    expect(Array.from(await runner.test({ query: "b", regex: true }, ["abc", "x"]))).toEqual([1, 0]);
  });

  it("時間内に返事がなければ、Worker を止めて SearchTimeoutError。次は作り直す", async () => {
    const made: FakeWorker[] = [];
    let respond = false;
    const runner = new WorkerRunner(() => {
      const w = new FakeWorker(respond);
      made.push(w);
      return w as unknown as Worker;
    }, 20);
    await expect(runner.test({ query: "a", regex: true }, ["a"])).rejects.toBeInstanceOf(SearchTimeoutError);
    expect(made[0]!.terminated).toBe(true);
    respond = true;
    expect(Array.from(await runner.test({ query: "a", regex: true }, ["a"]))).toEqual([1]);
    expect(made).toHaveLength(2);
  });
});

describe("数値の並列検索", () => {
  const rows = 100_000;
  const origin = BLOCK_ROWS * 3;
  function largeTable() {
    const values = Array<number | null>(rows).fill(null);
    values[1] = 9999;
    values[origin + BLOCK_ROWS + 1] = 99990;
    values[origin + BLOCK_ROWS * 2 + 1] = 19999;
    values[origin + BLOCK_ROWS] = 9999;
    values[origin + BLOCK_ROWS * 2] = 9999;
    const names = Array<string | null>(rows).fill(null);
    names[origin + BLOCK_ROWS] = "９９９９";
    return testTable("t", "表", [[meta("a", "数値", "number"), values], [meta("b", "文字", "text"), names]]);
  }

  it("数値の検索語を編集用の書式で照合し、空セルを無視する", () => {
    const rate = meta("a", "率", "number");
    rate.format.percent = true;
    const hits = searchBlock({ first: 20, width: 4, columns: [
      { col: 0, meta: rate, needle: "25%", values: Float64Array.of(NaN, 0.25) },
      { col: 1, meta: meta("b", "日付", "date"), needle: "2025-12", values: Float64Array.of(20_428, NaN) },
      { col: 2, meta: meta("c", "日時", "datetime"), needle: "01:02:03.004", values: Float64Array.of(3_723_004, 0) },
      { col: 3, meta: meta("d", "通貨", "currency"), needle: "123", values: Float64Array.of(-123, NaN) },
    ] });
    expect(Array.from(hits).sort((a, b) => a - b)).toEqual([81, 82, 83, 84]);
  });

  it.each([false, true])("順不同の返答や失敗後の再検索でも完全一致・起点・結果順を守る（失敗 %s）", async (fail) => {
    const t = largeTable();
    const first: { row: number; col: number }[] = [];
    let created = 0;
    let stopped = 0;
    class Child {
      id = ++created;
      onmessage!: (event: { data: SearchHits }) => void;
      onerror!: (event: Event) => void;
      terminate() { stopped++; }
      postMessage(task: SearchTask, transfer: ArrayBuffer[]) {
        const copy = structuredClone(task, { transfer });
        const answer = () => {
          if (fail && this.id === 1) this.onerror(new Event("error"));
          else this.onmessage({ data: searchBlock(copy) });
        };
        if (this.id === 1) setTimeout(answer, 0);
        else queueMicrotask(answer);
      }
    }
    const result = await findInTable(t, { query: "９９９９", regex: false, matchMode: "exact" }, new LocalRunner(), control(), undefined,
      { row: origin, col: 0, onFirst: (cell) => first.push(cell) },
      { concurrency: 2, createWorker: () => new Child() as unknown as Worker });
    expect(first).toEqual([{ row: origin + BLOCK_ROWS, col: 0 }]);
    expect(Array.from(result!.rows)).toEqual([1, origin + BLOCK_ROWS, origin + BLOCK_ROWS, origin + BLOCK_ROWS * 2]);
    expect(Array.from(result!.cols)).toEqual([0, 0, 1, 0]);
    expect(t.columns[0]!.data.value(1)).toBe(9999);
    expect(created).toBe(2);
    expect(stopped).toBe(created);
  });

  it("子Workerの応答待ちに取り消したら、部分結果を返さず終了する", async () => {
    const controller = new AbortController();
    let stopped = 0;
    const result = await findInTable(largeTable(), { query: "9999", regex: false }, new LocalRunner(), control(), undefined, undefined, {
      signal: controller.signal, concurrency: 2,
      createWorker: () => ({
        postMessage() { queueMicrotask(() => controller.abort()); },
        terminate() { stopped++; },
      }) as unknown as Worker,
    });
    expect(result).toBeNull();
    expect(stopped).toBe(2);
  });
});
