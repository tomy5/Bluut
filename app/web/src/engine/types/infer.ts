// ファイルの先頭や貼り付ける値から列の型を推定する。選択肢は読み込み時に全件で確かめる。

import {
  initialChoiceColor,
  DEFAULT_FORMAT,
  type ChoiceOption,
  type ColumnFormat,
  type ColumnMeta,
  type ColumnType,
  type CurrencyCode,
} from "../../shared/schema";
import { parseNumber } from "../io/parseNumber";
import { parseBoolean, parseCurrency, parseDate, parseDatetime, parseTime, type ParseContext } from "./values";

/** yearless：年のない日付（12/5）があるため、日付にせずテキストにした列（ファイルを開くとき。知らせに使う） */
/** assumedCurrency：「¥」（円と人民元）・「$」（米ドルとほかの国のドル）のように通貨が1つに決まらない記号から、円・米ドルとして読んだ列（知らせに使う） */
export type Inferred = Pick<ColumnMeta, "type" | "format" | "options" | "choiceInference"> & { yearless?: true; assumedCurrency?: true };

/** 通貨が1つに決まらない記号。読むときは円・米ドルとし、そう読んだことを知らせる */
const AMBIGUOUS_SYMBOLS = new Set(["¥", "$"]);

/** 年を補えば日付・日時として読める値か（年はなんでもよい。読めるかを見るだけ） */
const ANY_YEAR: ParseContext = { currentYear: 2000 };

/** 選択肢とみなす値の種類の上限 */
export const CHOICE_MAX_DISTINCT = 20;
/** 選択肢とみなす値の長さの上限 */
const CHOICE_MAX_LENGTH = 30;

/** 選択肢名として読み込むと前後の空白が失われる値は、テキストで残す。 */
export function isChoiceLabel(value: string): boolean {
  return value.length <= CHOICE_MAX_LENGTH && value === value.trim() && !/[\r\n]/.test(value);
}

export function isChoiceDistribution(count: number, distinct: number): boolean {
  return count >= 4 && distinct <= CHOICE_MAX_DISTINCT && distinct * 2 <= count;
}

function isStrictNumber(s: string): boolean {
  const t = s.trim();
  // 小数の桁が多い数（ほかのツールの計算結果など）も数とみなす。読み込むときに丸めて知らせる
  return t !== "" && !Number.isNaN(parseNumber(t, 0, t.length, false, true));
}

const PERCENT_VALUE = /^[^%]+%$/;

/** 値に付いた通貨の記号から通貨を決める（読み込みで、列の通貨と違う記号を見つけるためにも使う） */
export const SYMBOL_TO_CURRENCY: Record<string, CurrencyCode> = { "¥": "JPY", 円: "JPY", $: "USD", "€": "EUR" };

/** 選択肢の一覧を作る（出てきた順。色は共通の初期色） */
export function makeOptions(labels: Iterable<string>, autoColors = true): ChoiceOption[] {
  const options: ChoiceOption[] = [];
  for (const label of labels) {
    options.push({ id: options.length + 1, label, color: initialChoiceColor(options.length, autoColors) });
  }
  return options;
}

/**
 * 値（空欄は含めない）から型を推定する。判定の順：
 * 真偽値に読める文字（ファイルはテキスト） → 数値 → 通貨 → 日付 → 日時 → 時刻 → 選択肢 → テキスト
 */
export function inferType(values: readonly string[], ctx: ParseContext, source: "file" | "clipboard" = "file", inferChoices = source === "file"): Inferred {
  const result = (type: ColumnType, format: Partial<ColumnFormat> = {}, options: ChoiceOption[] = []): Inferred => ({
    type,
    format: { ...DEFAULT_FORMAT, ...format },
    options,
  });
  if (values.length === 0) return result("text");

  // 0 と 1 だけなら数値。ファイルの「はい」「○」などは選択肢にも変えず、元の表記を残す。
  const allBoolean = values.every((v) => parseBoolean(v) !== null);
  if (allBoolean && values.some((v) => !/^\s*[01]\s*$/.test(v))) {
    return result(source === "clipboard" ? "boolean" : "text");
  }

  if (values.every(isStrictNumber)) return result("number");
  // どの値も「12.5%」の形なら、% で見せる数値の列（値は 0.125）
  if (values.every((v) => PERCENT_VALUE.test(v.normalize("NFKC").trim()) && isStrictNumber(v.normalize("NFKC").trim().replace(/\s*%$/, "")))) {
    return result("number", { percent: true });
  }

  let symbol: string | null = null;
  let sawSymbol = false;
  const allCurrency = values.every((v) => {
    if (isStrictNumber(v)) return true;
    const c = parseCurrency(v, true);
    if (!c || c.symbol === null) return false;
    sawSymbol = true;
    symbol ??= c.symbol;
    return SYMBOL_TO_CURRENCY[c.symbol] === SYMBOL_TO_CURRENCY[symbol];
  });
  if (allCurrency && sawSymbol) {
    const currency = SYMBOL_TO_CURRENCY[symbol!] ?? "JPY";
    // 「¥」と「円」が混ざっていれば円に決まる。「¥」「$」だけのときは、そう読んだことを知らせる
    const sure = values.some((v) => { const s = parseCurrency(v, true)?.symbol; return s != null && !AMBIGUOUS_SYMBOLS.has(s); });
    return { ...result("currency", { currency }), ...(!sure && { assumedCurrency: true as const }) };
  }

  if (values.every((v) => parseDate(v, ctx) !== null)) return result("date");
  // 日付だけの値と時刻付きの値が混ざっていれば日時（日付だけの値は 0:00）
  if (values.every((v) => parseDatetime(v, ctx) !== null)) return result("datetime");
  let precision: "HH:mm" | "HH:mm:ss" | "HH:mm:ss.SSS" = "HH:mm";
  const allTimes = values.every((v) => {
    const ms = parseTime(v);
    if (ms === null) return false;
    if (ms % 1000 !== 0) precision = "HH:mm:ss.SSS";
    else if (ms % 60_000 !== 0 && precision === "HH:mm") precision = "HH:mm:ss";
    return true;
  });
  if (allTimes) return result("time", { timePattern: precision });
  // 年のない日付（12/5）は、ファイルを開くときは読まない：開いた年でデータが変わり、月/日と日/月の読み方も国で違うため。
  // テキストのまま残し、知らせて型の変更（今年として読む）を勧める
  if (ctx.currentYear === null && values.every((v) => parseDatetime(v, ANY_YEAR) !== null)) {
    return { ...result("text"), yearless: true };
  }

  // 数値や日付、取り込み元ごとの真偽値の扱いは変えない。
  if (!inferChoices) return result("text");

  const distinct = new Set<string>();
  for (const v of values) {
    if (!isChoiceLabel(v)) return result("text");
    distinct.add(v);
    if (distinct.size > CHOICE_MAX_DISTINCT) return result("text");
  }
  // 先頭の値で仮判定し、読み込み終了時に全件の分布を確かめる。
  if (isChoiceDistribution(values.length, distinct.size)) {
    return { ...result("choice", {}, makeOptions(distinct, ctx.autoColors)), choiceInference: { count: values.length, distinct: distinct.size } };
  }
  return result("text");
}
