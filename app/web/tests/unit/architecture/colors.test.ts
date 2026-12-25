import { describe, expect, it } from "vitest";
import { CHOICE_COLORS, type ChoiceColor } from "../../../src/shared/schema";
import { DARK_CHOICE_COLORS, DARK_COLORS, LIGHT_COLORS, applyColorScheme, choiceColor, theme } from "../../../src/grid/theme";
import { paletteColors, palettes } from "../../../src/ui/preferences/palettes";
import { parseColorScheme } from "../../../src/ui/preferences/colorScheme";

// 画面の色（明るい・暗い）。app.css の変数と、表（Canvas）の色が食い違わないことを確かめる
import { css } from "./appStyles";

/** セレクタのブロック（いくつあってもまとめる）にある「--名前: 値;」を集める */
function vars(selector: string): Map<string, string> {
  const found = new Map<string, string>();
  for (let start = css.indexOf(`\n${selector} {`); start >= 0; start = css.indexOf(`\n${selector} {`, start + 1)) {
    const body = css.slice(start, css.indexOf("}", start));
    for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) found.set(m[1]!, m[2]!.trim());
  }
  expect(found.size, `${selector} の変数が app.css にない`).toBeGreaterThan(0);
  return found;
}

const light = vars(":root");
const dark = vars(':root[data-theme="dark"]');
const colorVars = [...light.keys()].filter((k) => !k.startsWith("--font"));

// 文字と背景を別々に変更しても、両テーマで読める組み合わせを保つ。
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const linear = (start: number) => {
      const c = parseInt(hex.slice(start, start + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
  };
  const ratio = (luminance(a) + 0.05) / (luminance(b) + 0.05);
  return Math.max(ratio, 1 / ratio);
}

describe("app.css の色の変数", () => {
  it("操作ボタンと検索中のリンクは通常時も強調時も文字のコントラストを保つ", () => {
    for (const [vars, grid] of [[light, LIGHT_COLORS], [dark, DARK_COLORS]] as const) {
      for (const [text, fill] of [
        ["--on-accent", "--accent"], ["--on-accent", "--accent-strong"],
        ["--on-danger", "--danger-strong"], ["--on-danger", "--danger-hover"],
        ["--danger-text", "--surface"], ["--danger-text", "--danger-soft"],
      ] as const) {
        expect(contrast(vars.get(text)!, vars.get(fill)!), text + " / " + fill).toBeGreaterThanOrEqual(4.5);
      }
      for (const fill of [grid.findMatch, grid.findCurrent]) {
        expect(contrast(grid.link, fill)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("使っている変数はすべて明るい色で決めてある", () => {
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
    for (const name of used) expect(light.has(name), `${name} が :root にない`).toBe(true);
  });

  it("明るい色で決めた色の変数は、暗い色でもすべて決めてある（逆も）", () => {
    for (const name of colorVars) if (/^(#|rgb)/.test(light.get(name)!)) expect(dark.has(name), `${name} が暗い色にない`).toBe(true);
    for (const name of dark.keys()) expect(light.has(name), `${name} が :root にない`).toBe(true);
  });

  it("変数を決める場所のほかに、色をじかに書いていない", () => {
    const rest = css.replace(/:root(\[data-theme="dark"\])? \{[^}]*\}/g, "");
    expect(rest.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([]);
  });

  it("選択肢の色は、表（Canvas）と同じ色を使う", () => {
    for (const key of Object.keys(CHOICE_COLORS) as ChoiceColor[]) {
      expect(light.get(`--choice-${key}-bg`)?.toUpperCase()).toBe(CHOICE_COLORS[key].background);
      expect(light.get(`--choice-${key}-text`)?.toUpperCase()).toBe(CHOICE_COLORS[key].text);
      expect(dark.get(`--choice-${key}-bg`)?.toUpperCase()).toBe(DARK_CHOICE_COLORS[key].background);
      expect(dark.get(`--choice-${key}-text`)?.toUpperCase()).toBe(DARK_CHOICE_COLORS[key].text);
    }
  });
});

describe("表（Canvas）の色", () => {
  it("暗い色と明るい色を切り替える。選択肢の色も合わせて変わる", () => {
    applyColorScheme("dark");
    expect(theme.colors).toEqual(DARK_COLORS);
    expect(choiceColor("blue")).toEqual(DARK_CHOICE_COLORS.blue);
    applyColorScheme("light");
    expect(theme.colors).toEqual(LIGHT_COLORS);
    expect(choiceColor("blue")).toBe(CHOICE_COLORS.blue);
  });

  it("暗い色は明るい色と同じ項目をすべて持つ", () => {
    expect(Object.keys(DARK_COLORS).sort()).toEqual(Object.keys(LIGHT_COLORS).sort());
  });
});

describe("テーマ", () => {
  it("覚えているライト・ダークは OS によらない。覚えていなければ（ほかの値も）OS の色", () => {
    expect(parseColorScheme("light", true)).toBe("light");
    expect(parseColorScheme("dark", false)).toBe("dark");
    expect(parseColorScheme(null, true)).toBe("dark");
    expect(parseColorScheme(null, false)).toBe("light");
    expect(parseColorScheme("system", true)).toBe("dark");
  });
});

/** Canvas で不透明な色の上に半透明の選択色を描いた結果。 */
function blend(background: string, overlay: string): string {
  const alpha = parseInt(overlay.slice(7), 16) / 255;
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const top = parseInt(overlay.slice(i, i + 2), 16);
    return Math.round(base * (1 - alpha) + top * alpha).toString(16).padStart(2, "0");
  }).join("");
}

describe("カラーテーマ", () => {
  for (const palette of palettes) {
    for (const mode of ["light", "dark"] as const) {
      it(`${palette.name}（${mode}）のヘッダーで未保存の表示を読める`, () => {
        const { css: paletteVars } = paletteColors(palette, mode);
        const key = /\.save-status\.unsaved\s*\{[^}]*color:\s*var\((--[\w-]+)\)/.exec(css)![1]!;
        const color = (mode === "light" ? light : dark).get(key)!;
        expect(contrast(color, paletteVars["topbar-bg"])).toBeGreaterThanOrEqual(4.5);
      });

      it(`${palette.name}（${mode}）の健康診断は選択中もエラーの赤と空欄のグレーを保つ`, () => {
        const { grid } = paletteColors(palette, mode);
        const colors = { ...(mode === "light" ? LIGHT_COLORS : DARK_COLORS), ...grid };
        const background = blend(colors.checkError, colors.selection);
        const text = blend(colors.checkErrorText, colors.selection);
        const [r, g, b] = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
        expect(r!).toBeGreaterThan(Math.max(g!, b!) + 15);
        expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
        const dot = colors.emptyDot;
        const green = parseInt(dot.slice(3, 5), 16);
        expect(green).toBeGreaterThan(70);
        expect(green).toBeLessThan(210);
        expect(Math.abs(parseInt(dot.slice(1, 3), 16) - parseInt(dot.slice(5), 16))).toBeLessThan(25);
      });

      it(`${palette.name}（${mode}）の文字と選択枠を見分けられ、データの色に影響しない`, () => {
        const vars = mode === "light" ? light : dark;
        const { css, grid } = paletteColors(palette, mode);
        for (const key of Object.keys(css)) expect(vars.has("--" + key)).toBe(true);
        expect(grid.line).toBe(css.line);
        expect(css.accent).toBe(mode === "light" ? palette.light : palette.dark);
        if (mode === "light") {
          const mono = palette.id === "monochrome";
          expect(vars.get("--surface")!.toUpperCase()).toBe("#EFF1F4");
          expect(vars.get("--line")!.toUpperCase()).toBe(LIGHT_COLORS.line);
          expect(contrast(vars.get("--muted-2")!, css.surface)).toBeGreaterThanOrEqual(4.5);
          expect(css.surface).toBe(mono ? "#F1F1F1" : "#EFF1F4");
          expect(grid.background).toBe(mono ? "#EBEBEB" : "#E8EBEF");
          expect(contrast(LIGHT_COLORS.muted, grid.background!)).toBeGreaterThanOrEqual(4.5);
          expect(css.line).toBe(mono ? "#DCDCDC" : "#D7DCE2");
          for (const fill of [grid.background!, css.surface, css.subtle, css["subtle-2"], css.selected, css["topbar-bg"]]) {
            expect(contrast(LIGHT_COLORS.text, fill)).toBeGreaterThanOrEqual(4.5);
            if (mono) expect(fill).toMatch(/^#([0-9a-f]{2})\1\1$/i);
          }
        } else {
          expect(grid.background).toBe(DARK_COLORS.background);
          expect(grid.background).toBe(css.surface);
          expect(grid.line).toBe(DARK_COLORS.line);
          // 行の一部を選択すると、見出しの上に選択色が重なる。
          const partial = blend(grid.headerBackground!, grid.selection!);
          for (const fill of [grid.headerBackground!, grid.headerSelected!, partial]) {
            expect(contrast(grid.filteredRowNumber!, fill)).toBeGreaterThanOrEqual(4.5);
          }
          expect(vars.get("--surface")!.toUpperCase()).toBe(DARK_COLORS.background);
          expect(vars.get("--line")!.toUpperCase()).toBe(DARK_COLORS.line);
          for (const fill of [DARK_COLORS.background, css.subtle, css["subtle-2"], css.selected, css["topbar-bg"]]) {
            expect(contrast(DARK_COLORS.text, fill), fill).toBeGreaterThanOrEqual(4.5);
          }
        }
        expect(contrast(css.brand, css["topbar-bg"])).toBeGreaterThanOrEqual(4.5);
        for (const fill of [css.accent, css["accent-strong"]]) {
          expect(contrast(vars.get("--on-accent")!, fill)).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(css.accent, css.surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(css.accent, css.selected)).toBeGreaterThanOrEqual(3);
        expect(grid.selectionLine).toBe(css.accent);
        expect(grid.headerSelected).toBe(css.selected);
        for (const key of ["text", "findMatch", "formulaError", "checkWarning", "violation"]) {
          expect(grid).not.toHaveProperty(key);
        }
      });
    }
  }
});
