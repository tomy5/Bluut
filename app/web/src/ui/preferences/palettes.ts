import { DARK_COLORS, LIGHT_COLORS, type GridColors } from "../../grid/theme";
import type { ColorScheme } from "./colorScheme";

// アイコンは背景・縦線・上段・下段の順。名前は言語を切り替えても共通。
export const palettes = [
  { id: "original", name: "Original", icon: ["#053F46", "#50E7CE", "#FFFFFF", "#9CCBFF"],
    light: "#06766C", dark: "#50E7CE", lightBar: "#BDEDE4", darkBar: "#124B4D", ink: "#042E35" },
  { id: "midnight", name: "Midnight", icon: ["#101F42", "#50DCCB", "#F4FCFF", "#629FFF"],
    light: "#244E94", dark: "#88B8FF", lightBar: "#C6D9F5", darkBar: "#1B335B", ink: "#0F213D" },
  { id: "cobalt", name: "Cobalt", icon: ["#2549DC", "#91F5DE", "#FFFFFF", "#BCD4FF"],
    light: "#2549DC", dark: "#9AB0FF", lightBar: "#BFCBFF", darkBar: "#273D87", ink: "#152461" },
  { id: "glacier", name: "Glacier", icon: ["#E1F4FA", "#009D94", "#103359", "#2567BE"],
    light: "#036A91", dark: "#63DBF1", lightBar: "#C2EFFB", darkBar: "#174656", ink: "#0D3241" },
  { id: "iris", name: "Iris", icon: ["#29204C", "#C69AFF", "#FFFAFF", "#81DAFF"],
    light: "#6941B2", dark: "#C69AFF", lightBar: "#E1D3FF", darkBar: "#49316B", ink: "#2B1D46" },
  { id: "apricot", name: "Apricot", icon: ["#441F37", "#FF957E", "#FFF3DC", "#FFCA68"],
    light: "#A54131", dark: "#FF9D82", lightBar: "#FFD4BE", darkBar: "#643040", ink: "#441F37" },
  { id: "forest", name: "Forest", icon: ["#103E32", "#C7EF72", "#FFFFEB", "#64D6AA"],
    light: "#266237", dark: "#B8E77D", lightBar: "#D6EDBE", darkBar: "#204832", ink: "#103326" },
  { id: "porcelain", name: "Porcelain", icon: ["#FFF3DC", "#E55D43", "#17304A", "#087F82"],
    light: "#A14624", dark: "#FFAD85", lightBar: "#FFE6BB", darkBar: "#544337", ink: "#362D29" },
  { id: "monochrome", name: "Monochrome", icon: ["#202020", "#ABABAB", "#FFFFFF", "#D6D6D6"],
    light: "#363636", dark: "#E2E2E2", lightBar: "#DEDEDE", darkBar: "#242424", ink: "#151515" },
] as const;

export type Palette = typeof palettes[number];
export const defaultPalette = palettes[0];
const storageKey = "bluut.palette";

export function loadPalette(): Palette {
  try {
    const id = localStorage.getItem(storageKey);
    return palettes.find((item) => item.id === id) ?? defaultPalette;
  } catch {
    return defaultPalette;
  }
}

export function savePalette(palette: Palette): void {
  try {
    localStorage.setItem(storageKey, palette.id);
  } catch {
    // 保存できない環境でも、開いている画面には反映する。
  }
}

// 6桁の色同士を混ぜる。切り替え時だけ計算し、HTML と Canvas で同じ値を使う。
function mix(from: string, to: string, ratio: number): string {
  return "#" + [1, 3, 5].map((start) => {
    const a = parseInt(from.slice(start, start + 2), 16);
    const b = parseInt(to.slice(start, start + 2), 16);
    return Math.round(a + (b - a) * ratio).toString(16).padStart(2, "0");
  }).join("");
}

export function paletteColors(palette: Palette, scheme: ColorScheme) {
  const dark = scheme === "dark";
  const accent = dark ? palette.dark : palette.light;
  const bar = dark ? palette.darkBar : palette.lightBar;
  const mono = palette.id === "monochrome";
  const background = dark ? (mono ? "#343434" : DARK_COLORS.background) : LIGHT_COLORS.background;
  const base = dark ? (mono ? "#272727" : "#25272C") : background;
  const line = mono ? (dark ? "#B0B0B0" : "#808080") : (dark ? "#AAB0B7" : "#78828A");
  const panel = mix(base, bar, dark ? 0.29 : 0.27);
  const header = mix(background, bar, dark ? 0.58 : 0.37);
  const selected = mix(background, accent, dark ? 0.26 : 0.18);
  const brand = dark ? mix(accent, "#FFFFFF", 0.38) : palette.ink;
  const border = mix(panel, line, dark ? 0.37 : 0.3);
  const css = {
    brand, "topbar-bg": bar, accent, "accent-2": accent, "accent-strong": brand,
    selected, "accent-soft": mix(base, accent, 0.15), "selected-border": mix(base, accent, 0.52),
    subtle: panel, "subtle-2": header, hover: mix(base, accent, 0.13), "hover-2": mix(base, accent, 0.18),
    border, "border-soft": mix(panel, line, 0.21),
    "focus-ring": accent + "44", "info-bg": mix(base, accent, 0.12),
  };
  // 選択肢・警告・検索結果・数式の色には触れない。
  const grid: Partial<GridColors> = {
    headerBackground: header, headerSelected: selected, headerLine: border, placeholder: header,
    selection: accent + (dark ? "31" : "1D"), selectionLine: accent, activeBand: accent + "14",
    activeBandLine: accent + "88", checkbox: accent, toggleOnBackground: selected,
    toggleOnHover: mix(background, accent, 0.35), headerButtonHover: css["hover-2"],
    filteredRowNumber: accent, scrollTrack: panel,
  };
  return { css, grid };
}
