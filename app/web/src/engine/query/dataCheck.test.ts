import { describe, expect, it, vi } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import type { ColumnMeta } from "../../shared/schema";
import type { ColumnFilter } from "../../shared/protocol";
import { DICT_MIN_SIZE_TO_GIVE_UP, TextColumn } from "../store/column";
import type { Table } from "../store/table";
import { defaultContext } from "../types/values";
import { checkStatus, checkTable, hasEdgeSpace, markDuplicates, visibleSlots } from "./dataCheck";
import { matchRows, predicateForAll } from "./filter";

function table(specs: [ColumnMeta, (number | string | null)[]][]): Table {
  return testTable("t1", "表", specs);
}

const control = { shouldStop: () => false, pause: () => Promise.resolve() };

const marked = (marks: Uint8Array, n: number) => Array.from({ length: n }, (_, i) => marks[i]);

describe("文字列の先頭・末尾の空白", () => {
  it.each(["dict", "plain"])("%s 列で両端に空白があっても1件とし、同じ文字列が複数行あれば各行を数える", async (encoding) => {
    const values = [" A ", " A ", "　B", "C\t", "D\n", "E F", "G", null, " "];
    if (encoding === "plain") {
      for (let i = 0; i < DICT_MIN_SIZE_TO_GIVE_UP * 3; i++) values.push("番号" + i);
    }
    const t = table([[meta("c1", "コード", "text"), values]]);
    expect((t.columns[0]!.data as TextColumn).encoding).toBe(encoding);
    expect((await checkTable(t, control))?.[0]).toMatchObject({ empty: 1, edgeSpace: 6 });
  });

  it("先頭か末尾の空白・全角の空白・タブ・改行を見つけ、途中の空白は見つけない", () => {
    expect([" a", "a ", "　a", "a\t", "a\n", " "].map(hasEdgeSpace)).toEqual([true, true, true, true, true, true]);
    expect(["a b", "ab", ""].map(hasEdgeSpace)).toEqual([false, false, false]);
  });
});

describe("重複する値", () => {
  it("負数・0・飛び離れた数値・小数で診断件数と絞り込みの位置が一致する", async () => {
    for (const v of [-2, -0.5, -1e12]) {
      const t = table([[meta("c1", "値", "number"), [v, null, v, -0, 1, v, 0, null]]]);
      const slots = visibleSlots(t);
      expect(marked(markDuplicates(t.columns[0]!, slots, t.slotCount), 8)).toEqual([1, 0, 1, 1, 0, 1, 1, 0]);
      expect((await checkTable(t, control))?.[0]).toMatchObject({ empty: 2, duplicated: 5 });
    }
  });

  it("辞書の列：1件目も含めて印を付け、空のセルには付けない。大文字と小文字、前後の空白を区別する", () => {
    const t = table([[meta("c1", "コード", "text"), ["A", "a", "A", null, null, "A ", "B"]]]);
    expect((t.columns[0]!.data as TextColumn).encoding).toBe("dict");
    const marks = markDuplicates(t.columns[0]!, visibleSlots(t), t.slotCount);
    expect(marked(marks, 7)).toEqual([1, 0, 1, 0, 0, 0, 0]);
  });

  it("辞書をやめた列でも、同じに数える", async () => {
    const n = DICT_MIN_SIZE_TO_GIVE_UP * 3;
    const values = Array.from({ length: n }, (_, i) => (i === 1 ? "コード0" : i === 2 ? null : `コード${i}`));
    const t = table([[meta("c1", "コード", "text"), values]]);
    expect((t.columns[0]!.data as TextColumn).encoding).toBe("plain");
    const marks = markDuplicates(t.columns[0]!, visibleSlots(t), t.slotCount);
    expect(marked(marks, 4)).toEqual([1, 1, 0, 0]);
    expect(marks.reduce((a, b) => a + b, 0)).toBe(2);
    expect((await checkTable(t, control))?.[0]).toMatchObject({ empty: 1, duplicated: 2 });
  });

  it("数値・日付・真偽値は値で比べる", () => {
    const t = table([
      [meta("c1", "金額", "number"), [1, 2, 1, null, 2.5, 0]],
      [meta("c2", "日付", "date"), [20_428, 20_429, 20_430, 20_428, null, null]],
      [meta("c3", "済", "boolean"), [1, 0, 1, null, 1, 0]],
    ]);
    const slots = visibleSlots(t);
    expect(marked(markDuplicates(t.columns[0]!, slots, t.slotCount), 6)).toEqual([1, 0, 1, 0, 0, 0]);
    expect(marked(markDuplicates(t.columns[1]!, slots, t.slotCount), 6)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(marked(markDuplicates(t.columns[2]!, slots, t.slotCount), 6)).toEqual([1, 1, 1, 0, 1, 1]);
  });

  it("渡した行の中だけで比べる", () => {
    const t = table([[meta("c1", "コード", "text"), ["A", "A", "B", "B"]]]);
    const marks = markDuplicates(t.columns[0]!, [0, 2, 3], t.slotCount);
    expect(marked(marks, 4)).toEqual([0, 0, 1, 1]);
  });
});

describe("健康診断の数", () => {
  it("列ごとに、空のセル・先頭や末尾の空白・重複する値・数式エラーの件数を数え、対象でない欄は null にする", async () => {
    const t = table([
      [meta("c1", "コード", "text"), ["A", " A", "A", null, "B"]],
      [meta("c2", "金額", "number"), [1, 1, null, null, 3]],
      [meta("c3", "倍", "number", { formula: "[金額]*2" }), [2, 2, null, null, 6]],
    ]);
    const at = new Uint32Array(t.slotCount);
    at[2] = 1;
    at[3] = 1;
    t.columns[2]!.errors = { at, messages: ["計算できません"], count: 2, ids: new Map([["計算できません", 1]]), uses: [2], free: [] };
    const columns = await checkTable(t, control);
    expect(columns).toEqual([
      { columnId: "c1", empty: 1, edgeSpace: 1, duplicated: 2, errors: null, filtered: false },
      { columnId: "c2", empty: 2, edgeSpace: null, duplicated: 2, errors: null, filtered: false },
      { columnId: "c3", empty: 2, edgeSpace: null, duplicated: 2, errors: 2, filtered: false },
    ]);
  });

  it("絞り込み中は見えている行だけを数え、絞り込んでいる列に印を付ける", async () => {
    const t = table([
      [meta("c1", "コード", "text"), ["A", "A", "B ", "B ", "C"]],
      [meta("c2", "地域", "text"), ["東", "東", "東", "西", "西"]],
    ]);
    const filters: ColumnFilter[] = [{ columnId: "c2", condition: { kind: "equals", text: "東" } }];
    t.setFilter(filters, await matchRows(t, predicateForAll(t, filters, defaultContext()), control));
    const columns = await checkTable(t, control);
    expect(columns?.map((c) => [c.columnId, c.edgeSpace, c.duplicated, c.filtered])).toEqual([
      ["c1", 1, 2, false],
      ["c2", 0, 3, true],
    ]);
    const west: ColumnFilter[] = [{ columnId: "c2", condition: { kind: "equals", text: "西" } }];
    t.setFilter(west, await matchRows(t, predicateForAll(t, west, defaultContext()), control));
    expect((await checkTable(t, control))?.map((c) => [c.edgeSpace, c.duplicated])).toEqual([[1, 0], [0, 2]]);
  });

  it("1列だけでも、走査の途中で閉じたら完了を通知しない", async () => {
    const t = table([[meta("c1", "a", "text"), Array(50000).fill("a")]]);
    const seen: number[] = [];
    let stop = false;
    const result = await checkTable(t, {
      shouldStop: () => stop,
      pause: async () => { stop = true; },
      onProgress: (done) => seen.push(done),
    });
    expect(result).toBeNull();
    expect(seen).toEqual([0]);
  });

  it("進み具合は調べ終えた列の数。やめる知らせが来たら null を返す", async () => {
    const t = table([
      [meta("c1", "a", "text"), ["x"]],
      [meta("c2", "b", "text"), ["y"]],
      [meta("c3", "c", "text"), ["z"]],
    ]);
    const seen: number[] = [];
    let stop = false;
    const result = await checkTable(t, {
      shouldStop: () => stop,
      pause: () => Promise.resolve(),
      onProgress: (done) => {
        seen.push(done);
        if (done === 1) stop = true;
      },
    });
    expect(result).toBeNull();
    expect(seen).toEqual([0, 1]);
  });
});

describe("健康診断の並列処理", () => {
  function largeTable() {
    return table([
      [meta("a", "金額", "number"), Array.from({ length: 100_000 }, (_, i) => i === 0 ? null : i === 2 ? 1 : i)],
      [meta("b", "日付", "date"), Array(100_000).fill(20_428)],
    ]);
  }

  // 実際の転送と同様に、渡したバッファは送信側から使えなくする。
  function workers() {
    const pending: { values: Float64Array; worker: FakeWorker }[] = [];
    let ready!: () => void;
    const bothPosted = new Promise<void>((resolve) => { ready = resolve; });
    class FakeWorker {
      onmessage?: (event: { data: number }) => void;
      onerror?: (event: Event) => void;
      stopped = false;
      terminate() { this.stopped = true; }
      postMessage(data: Float64Array, transfer: ArrayBuffer[]) {
        pending.push({ worker: this, values: structuredClone(data, { transfer }) });
        if (pending.length === 2) ready();
      }
    }
    const options = { concurrency: 2, createWorker: () => new FakeWorker() as unknown as Worker };
    return { pending, bothPosted, options };
  }

  it("小さい表や並列数1では Worker を起動しない", async () => {
    let created = 0;
    const createWorker = () => {
      created++;
      throw new Error("起動不要");
    };
    const small = table([[meta("a", "値", "number"), [1, 1]], [meta("b", "数", "number"), [2, 3]]]);
    expect((await checkTable(small, control, { concurrency: 2, createWorker }))?.map((c) => c.duplicated)).toEqual([2, 0]);
    expect((await checkTable(largeTable(), control, { concurrency: 1, createWorker }))?.map((c) => c.duplicated)).toEqual([2, 100_000]);
    expect(created).toBe(0);
  });

  it("2列を同時に渡し、返答が逆順でも元の列順と値を保つ", async () => {
    const t = largeTable();
    const { pending, bothPosted, options } = workers();
    const progress: number[] = [];
    const result = checkTable(t, { ...control, onProgress: (done) => progress.push(done) }, options);
    await bothPosted;
    expect(pending[0]!.worker).not.toBe(pending[1]!.worker);
    for (const { worker, values } of [...pending].reverse()) {
      worker.onmessage!({ data: values.length === 99_999 ? 2 : 100_000 });
    }
    expect(await result).toMatchObject([
      { columnId: "a", empty: 1, edgeSpace: null, duplicated: 2 },
      { columnId: "b", empty: 0, edgeSpace: null, duplicated: 100_000 },
    ]);
    expect(progress).toEqual([0, 1, 2]);
    expect(t.columns.map((c) => c.data.value(3))).toEqual([3, 20_428]);
    expect(pending.every(({ worker }) => worker.stopped)).toBe(true);
  });

  it("Worker で失敗しても元の列を使って数え直す", async () => {
    const t = largeTable();
    const { pending, bothPosted, options } = workers();
    const result = checkTable(t, control, options);
    await bothPosted;
    for (const { worker } of pending) worker.onerror?.(new Event("error"));
    expect(await result).toMatchObject([{ empty: 1, duplicated: 2 }, { empty: 0, duplicated: 100_000 }]);
    expect(pending.every(({ worker }) => worker.stopped)).toBe(true);
  });

  it("列メニューの数値列1列だけでも、閉じたときに集計中の Worker を止める", async () => {
    const { pending, options } = workers();
    const controller = new AbortController();
    const t = largeTable();
    const result = checkTable(t, control, { ...options, signal: controller.signal }, [t.columns[0]!]);
    controller.abort();
    expect(await result).toBeNull();
    expect(pending).toHaveLength(1);
    expect(pending[0]!.worker.stopped).toBe(true);
  });

  it("診断を閉じると応答を待たずに全 Worker を止め、部分結果を返さない", async () => {
    const { pending, bothPosted, options } = workers();
    const controller = new AbortController();
    const result = checkTable(largeTable(), control, { ...options, signal: controller.signal });
    await bothPosted;
    controller.abort();
    expect(await result).toBeNull();
    expect(pending.every(({ worker }) => worker.stopped)).toBe(true);
  });
});

describe("列見出しの自動診断", () => {
  it("空欄と重複は正常。編集後は変更した列の空白だけを調べ直す", async () => {
    const t = table([[meta("a", "A", "text"), ["A", null]], [meta("b", "B", "text"), ["B", "B"]]]);
    expect(await checkStatus(t, control)).toEqual({ status: "normal", columns: { 0: ["empty"] } });
    const unchanged = vi.spyOn(t.columns[0]!.data, "get");
    t.columns[1]!.data.set(1, "B ");
    expect(await checkStatus(t, control)).toEqual({ status: "warning", columns: { 0: ["empty"], 1: ["edgeSpace"] } });
    expect(unchanged).not.toHaveBeenCalled();
    t.columns[1]!.data.set(1, "B");
    expect(await checkStatus(t, control)).toEqual({ status: "normal", columns: { 0: ["empty"] } });
  });

  it("エラー、未検査、不可視文字の順で優先し、表示行が同数でも内容が替われば再検査する", async () => {
    const t = table([
      [meta("a", "A", "text"), [" A", "B", "C"]],
      [meta("b", "B", "number", { formula: "1/0" }), [1, null, 3]],
      [meta("c", "C", "number", { validation: { kind: "number", min: 1 } }), [1, 2, 0]],
    ]);
    t.columns[1]!.errors = { count: 1, messages: ["error"], at: Uint32Array.of(0, 1, 0), ids: new Map([["error", 1]]), uses: [1], free: [] };
    const show = (slots: number[]) => t.setFilter([{ columnId: "a", condition: { kind: "notEmpty" } }], Uint8Array.from(slots));
    expect(await checkStatus(t, control)).toEqual({ status: "error", columns: { 0: ["edgeSpace"], 1: ["empty", "formula"] } });
    show([1, 0, 0]);
    expect(await checkStatus(t, control)).toEqual({ status: "incomplete", columns: { 0: ["edgeSpace"] } });
    t.columns[2]!.violations = { count: 1, marks: Uint8Array.of(0, 0, 1) };
    expect(await checkStatus(t, control)).toEqual({ status: "warning", columns: { 0: ["edgeSpace"] } });
    show([0, 1, 0]);
    expect(await checkStatus(t, control)).toEqual({ status: "error", columns: { 1: ["empty", "formula"] } });
    show([0, 0, 1]);
    expect(await checkStatus(t, control)).toEqual({ status: "error", columns: { 2: ["validation"] } });
    delete t.columns[2]!.meta.validation;
    expect(await checkStatus(t, control)).toEqual({ status: "normal", columns: {} });
  });

  it("同じ列で複数の種類を検出し、絞り込みで隠れた行の印は外す", async () => {
    const t = table([[meta("a", "A", "text"), ["A ", null]]]);
    expect(await checkStatus(t, control)).toEqual({ status: "warning", columns: { 0: ["empty", "edgeSpace"] } });
    t.setFilter([{ columnId: "a", condition: { kind: "empty" } }], Uint8Array.of(0, 1));
    expect(await checkStatus(t, control)).toEqual({ status: "normal", columns: { 0: ["empty"] } });
  });

  it("途中で中止した列を診断済みとして扱わない", async () => {
    const t = table([[meta("a", "A", "text"), ["A "]]]);
    const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(10);
    let stopped = false;
    try {
      expect(await checkStatus(t, { shouldStop: () => stopped, pause: async () => { stopped = true; } })).toEqual({ status: "stopped", columns: {} });
    } finally {
      clock.mockRestore();
    }
    expect(await checkStatus(t, control)).toEqual({ status: "warning", columns: { 0: ["edgeSpace"] } });
  });
});
