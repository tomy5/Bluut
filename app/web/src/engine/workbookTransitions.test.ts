import { expect, it } from "vitest";
import { reopen } from "../../tests/unit/engine/bluutFixtures";
import { meta, testTable } from "../../tests/unit/engine/tableFixtures";
import { writeBluut } from "./io/bluut/codec";
import { defaultContext } from "./types/values";
import { Workbook } from "./workbook";

it.each([20261219, 731])("履歴上限・分岐・保存を含む編集を独立した参照表と照合する（seed %i）", async seed => {
  let state = seed;
  const random = (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * max);
  };

  // 参照側は操作の逆算をせず、変更ごとに行単位の表全体を複製する。
  const initial = Array.from({ length: 5 }, (_, row) => [row + 1, 10 + row, 20 + row]);
  let book = new Workbook(defaultContext);
  book.loadTables([testTable("t1", "金額", initial[0]!.map((_, col) => [
    meta("c" + (col + 1), "金額" + col, "number"), initial.map(line => line[col]!),
  ]))]);
  book.markSaved();
  const snapshots = [initial];
  let index = 0;
  let saved = initial;
  const log: string[] = [];

  function verify() {
    const table = book.table("t1");
    expect(table.rowCount).toBe(5);
    expect(table.columns.map(c => c.meta.type)).toEqual(["number", "number", "number"]);
    expect(initial.map((_, r) => table.columns.map(c => c.data.value(table.slot(r))))).toEqual(snapshots[index]);
    expect(book.history.undoLabel !== null).toBe(index > 0);
    expect(book.history.redoLabel !== null).toBe(index + 1 < snapshots.length);
    expect(book.contentChanged()).toBe(snapshots[index] !== saved);
  }

  function step(action: "edit" | "undo" | "redo") {
    log.push(action);
    if (action === "edit") {
      const next = snapshots[index]!.map(line => line.slice());
      const size = 1 + random(2);
      const row = random(next.length - size + 1);
      const col = random(next[0]!.length - size + 1);
      // 操作番号から一意の値を作り、同じ値への変更を避ける。
      const values = Array.from({ length: size }, (_, r) =>
        Array.from({ length: size }, (_, c) => {
          const value = log.length * 100 + 2 * r + c;
          next[row + r]![col + c] = value;
          return String(value);
        }));
      log[log.length - 1] = `edit(${row},${col},${JSON.stringify(values)})`;
      if (size === 1) book.setCell("t1", row, "c" + (col + 1), values[0]![0]!);
      else book.pasteCells("t1", row, col, values);
      snapshots.splice(index + 1, Infinity, next);
      // 直近100操作と、その直前の状態。
      if (snapshots.length > 101) snapshots.shift();
      index = snapshots.length - 1;
    } else if (action === "undo") {
      book.undo();
      index = Math.max(0, index - 1);
    } else {
      book.redo();
      index = Math.min(snapshots.length - 1, index + 1);
    }
    verify();
  }

  async function save(reload: boolean) {
    log.push(reload ? "save+open" : "save");
    const file = await writeBluut(book);
    saved = snapshots[index]!;
    if (reload) {
      book = await reopen(file);
      snapshots.splice(0, Infinity, saved);
      index = 0;
    }
    book.markSaved();
    verify();
  }

  try {
    for (let i = 0; i < 106; i++) step("edit");
    for (let i = 0; i < 101; i++) step("undo");
    step("redo");
    await save(false);
    step("undo");
    step("redo");
    step("undo");
    step("edit");
    step("redo");
    for (let i = 1; i <= 180; i++) {
      const choice = random(10);
      step(choice < 5 ? "edit" : choice < 8 ? "undo" : "redo");
      if (i % 30 === 0) await save(i % 90 === 0);
    }
  } catch (cause) {
    throw new Error(`seed=${seed} 手順${log.length} 直近の操作: ${log.slice(-10).join(" → ")}`, { cause });
  }
});
