// 表の中の部品の絵：セルの値（文字・チェック・選択肢の札・% のバー）、計算できない印、見出しのボタンと型のアイコン。
// どれも、描く先（ctx）と場所とデータを受け取って描くだけで、状態は持たない（いつ・どこに描くかは GridView が決める）

import { linkTarget } from "../../shared/links";
import { isRightAligned, type ChoiceColor, type ColumnMeta } from "../../shared/schema";
import type { TextFitter } from "./ellipsis";
import type { FilterButtonRect } from "../layout/GridLayout";
import type { Rect } from "../layout/geometry";
import { percentRatio } from "./percentBar";
import { FONT_FAMILY, choiceColor, theme } from "../theme";
import { typeIconSpec, type TypeIconKind } from "./typeIcons";

/** 行と列の交点は選択色だけを残す。固定列とスクロール部分は別々に描く。 */
export function drawActiveBands(ctx: CanvasRenderingContext2D, horizontal: Rect | null, vertical: Rect | null, clipLeft: number): Path2D {
  ctx.fillStyle = theme.colors.activeBand;
  ctx.beginPath();
  if (horizontal) ctx.rect(horizontal.x, horizontal.y, horizontal.w, horizontal.h);
  if (vertical) ctx.rect(vertical.x, vertical.y, vertical.w, vertical.h);
  ctx.fill("evenodd");

  // 通常の罫線を描いた後で重ねる。帯の両端を閉じず、固定列の境目に余分な線を引かない。
  const edges = new Path2D();
  if (horizontal) {
    const { x, y, w, h } = horizontal;
    for (const edge of [y, y + h]) {
      const line = Math.round(edge) + 0.5;
      edges.moveTo(x, line);
      edges.lineTo(x + w, line);
    }
  }
  if (vertical) {
    const { x, y, w, h } = vertical;
    for (const edge of [x, x + w]) {
      // 左端では通常の罫線の位置が描画範囲外になるので、1px 内側に寄せる。
      const line = Math.round(edge) + (edge === clipLeft ? 0.5 : -0.5);
      edges.moveTo(line, y);
      edges.lineTo(line, y + h);
    }
  }
  return edges;
}

/** 表の中で改行の代わりに出す印 */
export const NEWLINE_MARK = "↵";
/** 1つのセルに描く文字の数の上限（一番広い列でも入りきらない数） */
const DRAWN_TEXT_MAX = 2000;

/** 表の中で見せる形：改行を「↵」の印にして1行に並べる。セルの幅より先は描かないので、長い値は先頭だけを使う */
export function oneLine(value: string): string {
  const head = value.length > DRAWN_TEXT_MAX ? value.slice(0, DRAWN_TEXT_MAX) : value;
  return head.includes("\n") || head.includes("\r") ? head.replaceAll(/\r?\n|\r/g, NEWLINE_MARK) : head;
}

/** セルの値を1つ描く（真偽値はチェックの四角、選択肢は札、ほかは文字）。x, w はセルの左端と幅、mid は縦の真ん中 */
export function drawCellValue(
  ctx: CanvasRenderingContext2D,
  fitter: TextFitter,
  meta: ColumnMeta,
  chips: Map<string, ChoiceColor> | null,
  value: string,
  x: number,
  w: number,
  mid: number,
  checkError = false,
): void {
  const pad = theme.cellPaddingX;
  if (meta.type === "boolean") {
    if (value !== "") drawCheckbox(ctx, x + pad, mid, value === "TRUE");
    return;
  }
  if (value === "") return;
  if (chips) {
    drawChip(ctx, fitter, value, x + pad, mid, w - pad * 2, chips.get(value), checkError);
    return;
  }
  if (meta.type === "number" && meta.format.percent && meta.format.bar) drawPercentBar(ctx, value, x, w, mid);
  const right = isRightAligned(meta.type);
  ctx.textAlign = right ? "right" : "left";
  // テキストの列で、値の全体がアドレスかメールアドレスなら、リンクの色と下線で描く（Ctrl+クリックで開ける）
  // 入りきらない文字は「…」で省略する（数・通貨・日付の列も同じ。値は変えない）
  const max = w - pad * 2;
  if (checkError) ctx.font = `700 ${theme.font}`;
  if (meta.type === "text" && linkTarget(value) !== null) {
    ctx.fillStyle = checkError ? theme.colors.checkErrorText : theme.colors.link;
    const text = fitter.fit(ctx, oneLine(value), max);
    ctx.fillText(text, x + pad, mid);
    // 下線は文字の幅まで。13px の文字の下端のすぐ下
    const underline = Math.min(ctx.measureText(text).width, max);
    ctx.fillRect(x + pad, Math.round(mid) + 8, Math.max(0, underline), 1);
    if (checkError) ctx.font = theme.font;
    return;
  }
  ctx.fillStyle = checkError ? theme.colors.checkErrorText : theme.colors.text;
  ctx.fillText(fitter.fit(ctx, oneLine(value), max), right ? x + w - pad : x + pad, mid);
  if (checkError) ctx.font = theme.font;
}

/** 真偽値のチェックの四角。x は左端、mid は縦の真ん中 */
function drawCheckbox(ctx: CanvasRenderingContext2D, x: number, mid: number, checked: boolean): void {
  const s = theme.checkboxSize;
  const y = mid - s / 2;
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, s - 1, s - 1, 3);
  if (checked) {
    ctx.fillStyle = theme.colors.checkbox;
    ctx.fill();
    ctx.strokeStyle = theme.colors.background;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 3.5, mid);
    ctx.lineTo(x + 6, mid + 3);
    ctx.lineTo(x + 10.5, mid - 3);
    ctx.stroke();
    ctx.lineWidth = 1;
  } else {
    ctx.strokeStyle = theme.colors.checkboxEmpty;
    ctx.stroke();
  }
}

/** 選択肢の札。maxW は札の幅の上限、key は色の名前（なければ灰色） */
function drawChip(
  ctx: CanvasRenderingContext2D,
  fitter: TextFitter,
  label: string,
  x: number,
  mid: number,
  maxW: number,
  key: ChoiceColor | undefined,
  checkError: boolean,
): void {
  const color = choiceColor(key ?? "gray");
  ctx.font = checkError ? `700 ${theme.chipFont}` : theme.chipFont;
  // 罫線の中心（整数 + 0.5px）に合わせ、上下の余白を同じにする。
  const center = Math.round(mid) + 0.5;
  const h = theme.chipHeight;
  // 札に入りきらない名前は「…」で省略する（札の左右の余白 8px ずつを除いた幅に収める）
  label = fitter.fit(ctx, label, maxW - 16);
  const metrics = ctx.measureText(label);
  const w = Math.min(maxW, metrics.width + 16);
  ctx.fillStyle = checkError ? theme.colors.headerBackground : color.background;
  ctx.beginPath();
  ctx.roundRect(x, center - h / 2, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = checkError ? theme.colors.checkErrorText : color.text;
  ctx.textAlign = "left";
  ctx.fillText(label, x + 8, center + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2);
  ctx.font = theme.font;
}

/**
 * % の列のバー：数字の後ろに、0% で長さ0・100% でセルの幅いっぱいの薄い帯を敷く（Excel のデータバーと同じ置き方）。
 * 100% を超えたら幅いっぱいで止め、右の端に濃い印を付ける。マイナスは描かない（2026-12-09 に開発者が決めた）。
 * 長さは表示の文字（12.5%）から求める（表には表示用の文字だけが届くため。桁を丸めた表示なら丸めた長さ）
 */
function drawPercentBar(ctx: CanvasRenderingContext2D, value: string, x: number, w: number, mid: number): void {
  const ratio = percentRatio(value);
  if (ratio === null || ratio <= 0) return;
  const c = theme.colors;
  const inset = 3;
  const top = mid - theme.rowHeight / 2 + inset;
  const height = theme.rowHeight - inset * 2;
  const full = Math.max(0, w - inset * 2);
  ctx.fillStyle = c.percentBar;
  ctx.fillRect(x + inset, top, full * Math.min(ratio, 1), height);
  if (ratio > 1) {
    ctx.fillStyle = c.percentBarOver;
    ctx.fillRect(x + inset + full - 3, top, 3, height);
  }
}

/** 計算列で計算できなかったセルの印：左上の赤い三角（理由はマウスを乗せると出す）。x, y はセルの左上 */
export function drawErrorMark(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const size = 7;
  ctx.fillStyle = theme.colors.formulaError;
  ctx.beginPath();
  ctx.moveTo(x + 1, y + 1);
  ctx.lineTo(x + 1 + size, y + 1);
  ctx.lineTo(x + 1, y + 1 + size);
  ctx.closePath();
  ctx.fill();
}

/** 型のアイコン（形は typeIcons.ts）。マウスを乗せると背景を付け、押せることを見せる */
export function drawTypeIcon(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  hover: boolean,
  kind: TypeIconKind,
  currency: ColumnMeta["format"]["currency"],
): void {
  const c = theme.colors;
  if (hover) {
    ctx.fillStyle = c.headerButtonHover;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 4);
    ctx.fill();
  }
  const spec = typeIconSpec(kind, currency);
  // 24×24 の枠で決めた形を、16px にして真ん中に置く
  const inner = 16;
  const scale = inner / 24;
  ctx.save();
  ctx.translate(rect.x + (rect.w - inner) / 2, rect.y + (rect.h - inner) / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = c.muted;
  ctx.fillStyle = c.muted;
  ctx.lineWidth = 2;
  if (spec.kind === "path") {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const d of spec.paths) ctx.stroke(new Path2D(d));
    if (spec.filledPath) ctx.fill(new Path2D(spec.filledPath));
  } else {
    if (spec.outline) ctx.stroke(new Path2D(spec.outline));
    ctx.font = `700 ${spec.fontSize}px ${FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(spec.text, 12, 12);
  }
  ctx.restore();
}

/** 矢印と絞り込みの印は同じボタンに描く。絞り込み中だけ背景も青くする。 */
export function drawFilterButton(ctx: CanvasRenderingContext2D, rect: FilterButtonRect, hover: boolean, on: boolean): void {
  const c = theme.colors;
  const { x, y, w, h, direction, position } = rect;
  if (on || hover) {
    ctx.fillStyle = on ? (hover ? c.toggleOnHover : c.toggleOnBackground) : c.headerButtonHover;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 3);
    ctx.fill();
  }
  const cy = y + (position === null ? h / 2 : 7);
  const cx = x + w / 2 + (direction ? 3.5 : 0);
  const half = direction ? 3.75 : 4.5;
  ctx.fillStyle = on ? c.selectionLine : c.muted;
  ctx.beginPath();
  ctx.moveTo(cx - half, cy - 4);
  ctx.lineTo(cx + half, cy - 4);
  ctx.lineTo(cx + 1.25, cy + 0.5);
  ctx.lineTo(cx + 1.25, cy + 4.5);
  ctx.lineTo(cx - 1.25, cy + 3.5);
  ctx.lineTo(cx - 1.25, cy + 0.5);
  ctx.closePath();
  ctx.fill();

  if (!direction) return;
  const sign = direction === "asc" ? -1 : 1;
  ctx.fillStyle = c.selectionLine;
  ctx.fillRect(x + 3, cy - 3, 1.5, 6);
  ctx.beginPath();
  ctx.moveTo(x + 0.5, cy + sign);
  ctx.lineTo(x + 3.75, cy + sign * 5);
  ctx.lineTo(x + 7, cy + sign);
  ctx.fill();
  if (position !== null) {
    ctx.save();
    ctx.font = theme.sortNumberFont;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(position), x + w / 2, y + h - 6, w - 1);
    ctx.restore();
  }
}

/** 両端が丸い四角を塗る（スクロールバーのつまみ） */
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  if (w <= 0 || h <= 0) return;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(w, h) / 2);
  ctx.fill();
}
