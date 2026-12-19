import { describe, expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { convertColumn } from "./convert";
import { inferType } from "./infer";
import { makeSeries } from "./series";
import { defaultContext, editText, formatValue, parseTime } from "./values";

const time = meta("c1", "開始", "time");

describe("時刻", () => {
  it("日付なしの時刻を日付やタイムゾーンに依存せずに読む", () => {
    expect(parseTime("00:00")).toBe(0);
    expect(parseTime("９：０５")).toBe(32_700_000);
    expect(parseTime("14時30分")).toBe(52_200_000);
    expect(parseTime("23:59:59.999")).toBe(86_399_999);
    for (const input of ["", "0", "24:00", "12:60", "12:34:60", "12:34:00.1234", "09:00Z"]) {
      expect(parseTime(input), input).toBeNull();
    }
  });

  it("分までの表示でも編集とテキストへの変換で精度を保つ", () => {
    const ms = 34_215_250;
    expect(formatValue(time, ms)).toBe("09:30");
    expect(editText(time, ms)).toBe("09:30:15.250");
    const table = testTable("t", "予定", [[time, [ms]]]);
    expect(convertColumn(table, 0, "text", defaultContext()).data.get(0)).toBe("09:30:15.250");
  });

  it("列全体の精度を使って表示形式を推定する", () => {
    expect(inferType(["09:00", "09:00:00.1", "10:30:01"], defaultContext())).toMatchObject({
      type: "time", format: { timePattern: "HH:mm:ss.SSS" },
    });
    expect(inferType(["09:00", "24:00"], defaultContext()).type).not.toBe("time");
  });

  it("1970年より前の日時も時刻に変換し、空欄は日付の削除件数から除く", () => {
    const table = testTable("t", "予定", [[meta("c", "日時", "datetime"), [-1, null, 0]]]);
    const result = convertColumn(table, 0, "time", defaultContext());
    expect(result.datesDropped).toBe(2);
    expect(result.data.get(0)).toBe(86_399_999);
    expect(result.data.isNull(1)).toBe(true);
    expect(result.data.get(2)).toBe(0);
  });

  it("連続入力は日付をまたいで増減できる", () => {
    expect(makeSeries(time, [86_398_000, 86_399_000]).at(0)).toBe(0);
    expect(makeSeries(time, [1000, 0]).at(0)).toBe(86_399_000);
  });
});
