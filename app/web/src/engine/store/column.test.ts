import { describe, expect, it } from "vitest";
import { createColumn, DICT_MIN_SIZE_TO_GIVE_UP, TextColumn, TypedColumn } from "./column";

describe("TypedColumn", () => {
  it("値と空値を区別して保持する", () => {
    const col = new TypedColumn("f64");
    col.push(1.5);
    col.push(null);
    col.push(0);
    expect(col.length).toBe(3);
    expect([0, 1, 2].map((s) => col.value(s))).toEqual([1.5, null, 0]);
  });

  it("初期容量を超えても値が失われない", () => {
    const col = new TypedColumn("i32");
    for (let i = 0; i < 5000; i++) {
      if (i % 7 === 0) col.pushNullFast();
      else col.pushNumber(i);
    }
    expect(col.length).toBe(5000);
    expect(col.value(4999)).toBe(4999);
    expect(col.value(4998)).toBeNull();
  });

  it("書き換えた値を読み戻せ、書き込みごとに列のバージョンが増える", () => {
    const col = new TypedColumn("f64");
    col.ensureLength(70_000);
    const version = col.version;
    col.set(5, 42);
    col.set(65_537, null);
    expect(col.value(5)).toBe(42);
    expect(col.value(65_537)).toBeNull();
    expect(col.version).toBe(version + 2);
  });

  it("伸ばした分は空値になる", () => {
    const col = new TypedColumn("u8");
    col.push(1);
    col.ensureLength(10);
    expect(col.value(0)).toBe(1);
    expect(col.value(9)).toBeNull();
  });

  it("型ごとに合った配列を使う", () => {
    const kinds = (["number", "currency", "date", "boolean", "choice", "text"] as const).map((t) => createColumn(t).storage);
    expect(kinds).toEqual(["f64", "f64", "i32", "u8", "u16", "text"]);
  });
});

describe("TextColumn", () => {
  it("辞書の共有文字列は一度だけ、非圧縮の文字列は書き換えた長さで数える", () => {
    const col = new TextColumn();
    col.push("ABC");
    const dict = col.estimatedBytes;
    col.push("ABC");
    expect(col.estimatedBytes).toBe(dict);
    col.loadPlain(0, ["ABC", "ABC"]);
    const plain = col.estimatedBytes;
    col.set(0, "長い文字列");
    expect(col.estimatedBytes - plain).toBe(4);
    col.loadPlain(0, ["ABC"]);
    expect(col.estimatedBytes).toBe(plain);
  });

  it("同じ値を辞書の1項目にまとめる", () => {
    const col = new TextColumn();
    for (const v of ["東京", "大阪", "東京", "東京"]) col.push(v);
    expect(col.encoding).toBe("dict");
    expect(col.dictionary()).toEqual(["", "東京", "大阪"]);
    expect(Array.from(col.codeSlice(0, 4))).toEqual([1, 2, 1, 1]);
  });

  it("空値は空文字と区別する", () => {
    const col = new TextColumn();
    col.push("");
    col.push(null);
    expect(col.value(0)).toBe("");
    expect(col.value(1)).toBeNull();
  });

  it("値がほとんど重ならない列は、辞書をやめて文字列の配列で持つ", () => {
    const col = new TextColumn();
    const n = DICT_MIN_SIZE_TO_GIVE_UP * 3;
    for (let i = 0; i < n; i++) col.push(i === 5 ? null : `電話${i}`);
    expect(col.encoding).toBe("plain");
    expect(col.length).toBe(n);
    expect(col.value(0)).toBe("電話0");
    expect(col.value(n - 1)).toBe(`電話${n - 1}`);
    expect(col.value(5)).toBeNull();
  });

  it("同じ値が多い列は、行が多くても辞書のまま持つ", () => {
    const col = new TextColumn();
    for (let i = 0; i < 100_000; i++) col.push(`支店${i % 8}`);
    expect(col.encoding).toBe("dict");
    expect(col.value(99_999)).toBe("支店7");
  });

  it("書き換えで新しい値が増えたら、辞書に足す", () => {
    const col = new TextColumn();
    col.push("a");
    col.set(0, "a");
    expect(col.dictionary()).toEqual(["", "a"]);
    col.set(0, "b");
    expect(col.dictionary()).toEqual(["", "a", "b"]);
    expect(col.value(0)).toBe("b");
  });
});

it("通常配列の文字を消したら文字列への参照も外す", () => {
  const col = new TextColumn();
  col.loadPlain(0, ["長文".repeat(5000), "残す"]);
  const before = col.estimatedBytes;
  col.set(0, null);
  expect(col.estimatedBytes).toBe(before - 20000);
  expect(col.plainSlice(0, 2)).toEqual(["", "残す"]);
  expect(col.value(0)).toBeNull();
});

it("辞書を再構築しても共有値・空値・空文字の区別と追加入力を保つ", () => {
  const col = new TextColumn();
  for (const s of ["共通", "共通", null, "", "変更"]) col.push(s);
  for (let i = 0; i < 1000; i++) col.set(4, "文".repeat(5000) + i);
  expect(col.estimatedBytes).toBeLessThan(1024 * 1024);
  expect(col.dictionary()).not.toContain("変更");
  expect(col.value(4)).toBe("文".repeat(5000) + 999);
  col.set(4, "共通");
  expect(col.code(4)).toBe(col.code(0));
  expect(Array.from({ length: 5 }, (_, i) => col.value(i))).toEqual(["共通", "共通", null, "", "共通"]);
});
