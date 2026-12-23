import { describe, expect, it } from "vitest";
import { FONT_FAMILY, MONO_FAMILY, theme } from "../../../src/grid/theme";

// フォントは src/grid/theme.ts と src/ui/app.css で揃える
import { css } from "./appStyles";

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} が app.css にない`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("フォント", () => {
  it("画面全体はグリッドの見出しと同じフォント", () => {
    expect(block(":root")).toContain(`font-family: ${FONT_FAMILY};`);
  });

  it("UI と列名は同梱の Noto Sans JP、セルと列番号は等幅フォントを使う", () => {
    expect(FONT_FAMILY.startsWith('"Noto Sans JP"')).toBe(true);
    expect(css).toContain('url("/fonts/NotoSansJP.woff2")');
    expect(theme.headerFont).toBe(`600 13px ${FONT_FAMILY}`);
    expect(theme.sortNumberFont).toBe(`600 10px ${FONT_FAMILY}`);
    expect(block(".column-name-input")).toContain("font-family: inherit;");
    expect(theme.font).toBe(`13px ${MONO_FAMILY}`);
    expect(theme.columnNumberFont).toBe(theme.font);
  });

  it("等幅のフォントの指定（--mono-font）はセルと同じ。セルの入力欄はそれを使う", () => {
    expect(block(":root")).toContain(`--mono-font: ${MONO_FAMILY};`);
    expect(block(".cell-editor")).toContain("font: 13px var(--mono-font);");
  });

  it("アプリに入れた Noto Sans Mono を、等幅のフォントの先頭に置く", () => {
    expect(MONO_FAMILY.startsWith('"Noto Sans Mono"')).toBe(true);
    expect(css).toContain('font-family: "Noto Sans Mono";');
    expect(css).toContain('url("/fonts/NotoSansMono-latin.woff2")');
  });
});
