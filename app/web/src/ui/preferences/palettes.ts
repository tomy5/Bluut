import { DARK_COLORS, LIGHT_COLORS, type GridColors } from "../../grid/theme";
import type { ColorScheme } from "./colorScheme";

// アイコンは背景・縦線・上段・下段の順。名前は言語を切り替えても共通。
export const palettes = [
  { id: "original", name: "Original", icon: ["#E1EFFF", "#54ADF2", "#164BC4", "#4688DD"],
    light: "#1247CE", dark: "#ACD7FF", lightBar: "#C8DAF2", darkBar: "#526B8C", ink: "#10378C" },
  { id: "midnight", name: "Midnight", icon: ["#101F42", "#50DCCB", "#F4FCFF", "#629FFF"],
    light: "#244E94", dark: "#BCD5F6", lightBar: "#B9CCE8", darkBar: "#525F76", ink: "#0F213D" },
  { id: "cobalt", name: "Cobalt", icon: ["#2549DC", "#91F5DE", "#FFFFFF", "#BCD4FF"],
    light: "#2549DC", dark: "#BDCEFF", lightBar: "#B2BEF2", darkBar: "#586599", ink: "#152461" },
  { id: "glacier", name: "Glacier", icon: ["#E1F4FA", "#009D94", "#103359", "#2567BE"],
    light: "#036A91", dark: "#A2E5F1", lightBar: "#B5E2EE", darkBar: "#496E79", ink: "#0D3241" },
  { id: "iris", name: "Iris", icon: ["#29204C", "#C69AFF", "#FFFAFF", "#81DAFF"],
    light: "#6941B2", dark: "#DFC7FF", lightBar: "#D4C6F2", darkBar: "#705F89", ink: "#2B1D46" },
  { id: "apricot", name: "Apricot", icon: ["#441F37", "#FF957E", "#FFF3DC", "#FFCA68"],
    light: "#A54131", dark: "#FFCABE", lightBar: "#F2C7B1", darkBar: "#855F66", ink: "#441F37" },
  { id: "forest", name: "Forest", icon: ["#103E32", "#C7EF72", "#FFFFEB", "#64D6AA"],
    light: "#266237", dark: "#CCEBAF", lightBar: "#C9E0B1", darkBar: "#52705E", ink: "#103326" },
  { id: "porcelain", name: "Porcelain", icon: ["#FFF3DC", "#E55D43", "#17304A", "#087F82"],
    light: "#A14624", dark: "#FFD6B5", lightBar: "#F2D9AE", darkBar: "#7B6758", ink: "#362D29" },
  { id: "monochrome", name: "Monochrome", icon: ["#202020", "#ABABAB", "#FFFFFF", "#D6D6D6"],
    light: "#363636", dark: "#E8E8E8", lightBar: "#D1D1D1", darkBar: "#676767", ink: "#151515" },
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
  const colors = dark ? DARK_COLORS : LIGHT_COLORS;
  const surface = dark ? colors.background : mono ? "#F1F1F1" : "#EFF1F4";
  const gridLine = mono && !dark ? "#DCDCDC" : colors.line;
  const background = mono && dark ? "#575757" : surface;
  const base = dark ? (mono ? "#4A4A4A" : "#444B56") : background;
  const line = mono ? (dark ? "#B0B0B0" : "#808080") : (dark ? "#AAB0B7" : "#78828A");
  const panel = mix(base, bar, dark ? 0.29 : 0.27);
  const header = mix(background, bar, dark ? 0.58 : 0.37);
  const selected = mix(background, accent, dark ? 0.14 : 0.18);
  const brand = dark ? mix(accent, "#FFFFFF", 0.75) : palette.ink;
  const border = mix(panel, line, dark ? 0.37 : 0.3);
  const css = {
    surface, line: gridLine, brand, "topbar-bg": bar, accent, "accent-2": accent, "accent-strong": brand,
    selected, "accent-soft": mix(base, accent, 0.15), "selected-border": mix(base, accent, 0.52),
    subtle: panel, "subtle-2": header, hover: mix(base, accent, 0.13), "hover-2": mix(base, accent, 0.18),
    border, "border-soft": mix(panel, line, 0.21),
    "focus-ring": accent + "44", "info-bg": mix(base, accent, 0.12),
  };
  // 選択肢・警告・検索結果・数式の色には触れない。
  const grid: Partial<GridColors> = {
    background: mono && !dark ? "#EBEBEB" : colors.background, line: gridLine,
    headerBackground: header, headerSelected: selected, headerLine: border, placeholder: header,
    selection: accent + (dark ? "24" : "1D"), selectionLine: accent, activeBand: accent + "14",
    activeBandLine: accent + "88", checkbox: accent, toggleOnBackground: selected,
    toggleOnHover: mix(background, accent, 0.35), headerButtonHover: css["hover-2"],
    filteredRowNumber: dark ? mix(accent, "#FFFFFF", 0.92) : accent, scrollTrack: panel,
  };
  return { css, grid };
}
