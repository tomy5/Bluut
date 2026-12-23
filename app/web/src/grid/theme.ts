// グリッドの見た目。画面のフォントは端末のものを使う（読み込みが要らず、起動が速いため）。
// セルの値と行番号は等幅（桁がそろい、値を見比べやすい）。列ヘッダーは画面のほかの部分と同じフォント。
// 入力欄（src/ui/app.css の .cell-editor）も MONO_FAMILY と同じにする。
// 色は明るい画面（LIGHT_COLORS）と暗い画面（DARK_COLORS）の2組。画面のほかの部分の色は app.css の変数で同じように切り替える。

import { CHOICE_COLORS, type ChoiceColor } from "../shared/schema";

const SYSTEM_FONT = 'system-ui, -apple-system, "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif';

export let FONT_FAMILY = SYSTEM_FONT;

/** 起動時と表示言語の切り替え時に、Canvas と画面全体で同じ書体を選ぶ。 */
export function applyUiFont(locale: string, platform: string): string {
  FONT_FAMILY = locale === "ja" && /^Win/.test(platform)
    ? `"BIZ UDPGothic", "BIZ UDPゴシック", ${SYSTEM_FONT}`
    : SYSTEM_FONT;
  return FONT_FAMILY;
}

/**
 * 等幅（必須。英字と数字の混ざったコードでも桁がずれないように）。英数字はアプリに入れた Noto Sans Mono（app.css の @font-face。
 * どのパソコンでも同じ見た目。2026-12-10 に開発者が決めた。前は各OSの等幅フォント）、日本語は Windows では等幅の BIZ UDゴシック、
 * Mac ではヒラギノ角ゴ。BIZ UDゴシックを先にすると英数字が細くなるので、英数字には使わない（2026-12-08 に開発者が決めた）。
 * app.css の --mono-font と同じにする
 */
export const MONO_FAMILY = '"Noto Sans Mono", "BIZ UDGothic", "Hiragino Sans", "Yu Gothic UI", Meiryo, monospace';

/** 明るい画面の表の色 */
export const LIGHT_COLORS = {
  background: "#FFFFFF",
  text: "#1F2328",
  muted: "#57606A",
  line: "#E5E7EB",
  headerBackground: "#F6F8FA",
  headerSelected: "#DDE5F7",
  headerLine: "#D0D7DE",
  frozenLine: "#8C959F",
  placeholder: "#EEF1F4",
  activeBandLine: "rgba(29, 78, 216, 0.47)",
  activeBand: "rgba(29, 78, 216, 0.055)",
  selection: "rgba(29, 78, 216, 0.08)",
  selectionLine: "#1D4ED8",
  checkbox: "#1D4ED8",
  checkboxEmpty: "#8C959F",
  scrollTrack: "#F6F8FA",
  scrollThumb: "#BFC6CE",
  scrollThumbActive: "#8C959F",
  /** 見出しのボタンにマウスを乗せたときの背景 */
  headerButtonHover: "#E1E6EC",
  /** 見出しの「グループ化」をオンにしている列のボタンの背景 */
  toggleOnBackground: "#DBEAFE",
  toggleOnHover: "#BFDBFE",
  /** 行・列の縞模様（半透明なので、行と列の縞が重なったところは少し濃くなる。選んだ範囲や検索の色より目立たない） */
  stripe: "rgba(31, 35, 40, 0.055)",
  /** 検索で見つけたセル（今の1件はもっと濃く） */
  findMatch: "#FEF3C7",
  violation: "rgba(220, 38, 38, 0.14)",
  findCurrent: "#FCD34D",
  /** 絞り込み中の行番号（絞り込む前の番号で、飛んでいることが分かるように色を変える） */
  filteredRowNumber: "#1D4ED8",
  /** テキストの列で、値の全体が Web のアドレスかメールアドレスのセル（Ctrl+クリックで開ける） */
  link: "#064EAB",
  checkWarning: "#FFF0A8",
  checkError: "#FFDADA",
  checkErrorText: "#A31322",
  /** 計算列で計算できなかったセルの印（左上の三角） */
  formulaError: "#CF222E",
  duplicateDot: "#487AB5",
  validationDot: "#D86008",
  warningDot: "#D99A00",
  /** % の列のバー（数字の後ろに敷くので薄く）と、100% を超えた印（右の端） */
  percentBar: "rgba(29, 78, 216, 0.16)",
  percentBarOver: "#1D4ED8",
};

export type GridColors = { [K in keyof typeof LIGHT_COLORS]: string };

/** 暗い画面の表の色（明るい画面と同じ名前で、暗い背景で同じくらい見分けられる色） */
export const DARK_COLORS: GridColors = {
  background: "#323438",
  text: "#E6E8EB",
  muted: "#B5BAC2",
  line: "#494C51",
  headerBackground: "#3C3F44",
  headerSelected: "#405579",
  headerLine: "#575B61",
  frozenLine: "#92989f",
  placeholder: "#3C3F44",
  activeBandLine: "rgba(83, 155, 245, 0.72)",
  activeBand: "rgba(83, 155, 245, 0.10)",
  selection: "rgba(83, 155, 245, 0.16)",
  selectionLine: "#539BF5",
  checkbox: "#539BF5",
  checkboxEmpty: "#92989f",
  scrollTrack: "#3C3F44",
  scrollThumb: "#696E75",
  scrollThumbActive: "#92989f",
  headerButtonHover: "#494C51",
  toggleOnBackground: "#344E70",
  toggleOnHover: "#43618A",
  stripe: "rgba(205, 217, 229, 0.06)",
  findMatch: "#463B1D",
  violation: "rgba(255, 113, 113, 0.23)",
  findCurrent: "#604900",
  filteredRowNumber: "#88C5FF",
  link: "#AEDAFF",
  checkWarning: "#554515",
  checkError: "#59272D",
  checkErrorText: "#FFB4B4",
  formulaError: "#F47067",
  duplicateDot: "#81B7ED",
  validationDot: "#FFA34B",
  warningDot: "#FCD34D",
  percentBar: "rgba(83, 155, 245, 0.26)",
  percentBarOver: "#539BF5",
};

/** 暗い画面の選択肢の色（名前と順は明るい画面と同じ。背景を暗く、文字を明るくする） */
export const DARK_CHOICE_COLORS: Record<ChoiceColor, { background: string; text: string }> = {
  gray: { background: "#494C51", text: "#E1E5EA" },
  blue: { background: "#1E3A5F", text: "#A5C8FF" },
  green: { background: "#1F3D2B", text: "#9BE9A8" },
  orange: { background: "#4A2C17", text: "#FFC28A" },
  red: { background: "#4C1D1D", text: "#FFB3AD" },
  purple: { background: "#352A54", text: "#D2C2FF" },
  teal: { background: "#12403D", text: "#8EE6DA" },
  pink: { background: "#4A1F37", text: "#FFB3D9" },
};

let dark = false;

/** 画面の色を切り替える（表は描き直すと新しい色になる） */
export function applyColorScheme(next: "light" | "dark"): void {
  dark = next === "dark";
  Object.assign(theme.colors, dark ? DARK_COLORS : LIGHT_COLORS);
}

/** 選択肢の色の、今の画面での背景と文字の色（Canvas に描くとき） */
export function choiceColor(color: ChoiceColor): { background: string; text: string } {
  return dark ? DARK_CHOICE_COLORS[color] : CHOICE_COLORS[color];
}

const healthRowHeight = 14;
const columnNumberHeight = 20;
const columnNameTop = healthRowHeight + columnNumberHeight;

export const theme = {
  /** セルの値と行番号 */
  font: `13px ${MONO_FAMILY}`,
  get headerFont() { return `600 13px ${FONT_FAMILY}`; },
  /** 列番号（1, 2, 3…）。行番号と同じ等幅・同じ大きさ */
  columnNumberFont: `13px ${MONO_FAMILY}`,
  chipFont: `12px ${MONO_FAMILY}`,
  /** 複数の列で並べ替えたときに、並べ替え・絞り込みのボタンに添える順番（1・2・3…） */
  get sortNumberFont() { return `600 10px ${FONT_FAMILY}`; },
  rowHeight: 28,
  /** 上から健康診断、列番号、型アイコンと列名の3段。 */
  healthRowHeight,
  columnNumberHeight,
  columnNameTop,
  headerHeight: columnNameTop + 28,
  cellPaddingX: 10,
  scrollbarSize: 12,
  minThumb: 24,
  /** 列の境目から何 px 以内なら、幅を変えるつまみとして扱うか */
  resizeHandle: 4,
  checkboxSize: 14,
  chipHeight: 19,
  /** 今の画面の色（明るい・暗い）。applyColorScheme で入れ替わる */
  colors: { ...LIGHT_COLORS } as GridColors,
} as const;
