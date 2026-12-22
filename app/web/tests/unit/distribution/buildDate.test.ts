import { expect, it } from "vitest";
import { buildDate } from "../../../tools/packaging/buildDate";

it.each([
  ["2026-12-13T14:59:59.999Z", "2026-12-13"],
  ["2026-12-13T15:00:00.000Z", "2026-12-14"],
  ["2026-12-31T15:00:00.000Z", "2027-01-01"],
])("ビルド日は日本時間の午前0時に切り替わる（%s）", (instant, expected) => {
  expect(buildDate(new Date(instant))).toBe(expected);
});
