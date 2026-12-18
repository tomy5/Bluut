// 列の型のアイコン（Power Query にならう）。表の見出し（Canvas）と、型を選ぶメニュー・列の設定・ヘルプ（React の SVG）の
// 両方で同じ形を使うため、形をここに1か所で決める。DOM にも React にも依存しない。
//
// - テキスト：Aa　数値：1.2　通貨：コインの中にその列の通貨記号（¥ $ €）　型が未決定：破線の角丸四角
// - 計算列：ƒx（数式の結果の型は名前に添える）
// - 日付：カレンダー　日時：カレンダーと時計　時刻：時計　真偽値：チェックの付いた四角　選択肢：プルダウン
// 言葉を使わないので、日本語を読まない人にも同じように伝わる。名前はマウスを乗せると出す。

import { CURRENCIES, TYPE_LABELS, type ColumnType, type CurrencyCode } from "../../shared/schema";
import { msg } from "../../shared/i18n";

/**
 * 型のアイコンの種類。"auto" は型がまだ決まっていない列（最初の値で決める）。
 * "formula" は計算列（型は数式の結果で決まる。値の型の名前はマウスを乗せると出す）
 */
export type TypeIconKind = ColumnType | "auto" | "formula";

export type TypeIconSpec =
  /** 文字のアイコン。outline は文字を囲む枠 */
  | { kind: "text"; text: string; fontSize: number; outline?: string }
  /** 24×24 の SVG パス。filledPath は線を引かずに塗りつぶす */
  | { kind: "path"; paths: string[]; filledPath?: string };

// 小さい見出しでも小数点と数字の間に余白を残す。
const DECIMAL = ["M2 9l3.5-3v12", "M10 17.5h.3", "M14 9.5a3.7 3.7 0 1 1 6.3 2.6L14 18h8"];

// 未確定の型は四隅だけを描く。小さい見出しでも線の切れ目が残るようにする。
const AUTO = ["M9 3H6a3 3 0 0 0-3 3v3M15 3h3a3 3 0 0 1 3 3v3M21 15v3a3 3 0 0 1-3 3h-3M9 21H6a3 3 0 0 1-3-3v-3"];

const COIN = "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0";

const FORMULA = ["M14 4C11 3 9 4 8.5 7L6 18q-.6 3-4 2M4 10h6", "M14 11l6 8M22 11l-10 8"];

const CALENDAR = [
  "M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z",
  "M4 10h16",
  "M8.5 3v4",
  "M15.5 3v4",
];

const CALENDAR_CLOCK = [
  "M10.8 20H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4.8",
  "M3 9h16",
  "M8 3v4",
  "M14 3v4",
  "M10 17a6 6 0 1 0 12 0a6 6 0 1 0-12 0",
  "M16 14v3l2.3 1.6",
];

const CLOCK = ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", "M12 6.5V12l4 3"];

const CHECKBOX = ["M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z", "M8.5 12.5l2.5 2.5 4.5-5.5"];

const DROPDOWN = ["M5 5h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z"];

export function typeIconSpec(kind: TypeIconKind, currency: CurrencyCode = "JPY"): TypeIconSpec {
  switch (kind) {
    case "text":
      return { kind: "text", text: "Aa", fontSize: 17 };
    case "number":
      return { kind: "path", paths: DECIMAL };
    case "currency":
      return { kind: "text", text: CURRENCIES[currency].symbol, fontSize: 15, outline: COIN };
    case "date":
      return { kind: "path", paths: CALENDAR };
    case "datetime":
      return { kind: "path", paths: CALENDAR_CLOCK };
    case "time":
      return { kind: "path", paths: CLOCK };
    case "boolean":
      return { kind: "path", paths: CHECKBOX };
    case "choice":
      return { kind: "path", paths: DROPDOWN, filledPath: "M7 9.5h10L12 15.5z" };
    case "auto":
      return { kind: "path", paths: AUTO };
    case "formula":
      return { kind: "path", paths: FORMULA };
  }
}

/** アイコン横は型名だけ。単独の説明や読み上げには通貨記号も付ける。 */
export function typeIconLabel(kind: TypeIconKind, currency?: CurrencyCode): string {
  if (kind === "auto") return msg.types.auto;
  if (kind === "formula") return msg.types.formula;
  if (kind === "currency" && currency) return msg.types.withSymbol(TYPE_LABELS.currency, CURRENCIES[currency].symbol);
  return TYPE_LABELS[kind];
}
