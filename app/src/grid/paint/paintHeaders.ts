// 表の見出し（列番号・列名・ボタン）と、表の下の集計行の絵

import { msg } from "../../shared/i18n";
import type { CellRange } from "../../shared/protocol";
import { TYPE_ICON_SPACE } from "../gridTypes";
import { drawErrorMark, drawFilterButton, drawTypeIcon } from "./paintParts";
import { headerButtonShown, isFiltered, isHovered, summaryCell, typeIconKind, type ColumnIssue, type PaintState } from "./paintState";
import { FONT_FAMILY, theme } from "../theme";

/** 列番号の両側に情報と警告を分ける。狭い列では間隔と記号を縮め、判定にも同じ座標を使う。 */
export function headerMarks(ctx: CanvasRenderingContext2D, v: PaintState, col: number) {
  const x = v.layout.columnX(col);
  const w = v.layout.widths[col]!;
  const issues = v.columnIssues[col] ?? [];
  const right: ColumnIssue[] = [];
  if (issues.includes("formula")) right.push("formula");
  if (issues.includes("validation")) right.push("validation");
  if (issues.includes("edgeSpace")) right.push("edgeSpace");
  const leftCount = issues.includes("empty") ? 2 : v.duplicateColumns.has(col) ? 1 : 0;
  const step = Math.min(16, (w - 16) / Math.max(1, leftCount + right.length));
  const left = x + 4 + step * leftCount;
  const end = x + w - 4 - step * right.length;
  ctx.font = theme.columnNumberFont;
  const number = (col + 1).toLocaleString("ja-JP");
  const width = Math.min(ctx.measureText(number).width, end - left);
  const center = Math.max(left + width / 2, Math.min(x + w / 2, end - width / 2));
  const marks: { kind: ColumnIssue; cx: number }[] = [];
  if (v.duplicateColumns.has(col)) marks.push({ kind: "duplicate", cx: x + 4 + step / 2 });
  if (issues.includes("empty")) marks.push({ kind: "empty", cx: x + 4 + step * 1.5 });
  right.forEach((kind, i) => marks.push({ kind, cx: center + width / 2 + step * (i + .5) }));
  return { number, width, center, marks, step };
}

function drawMark(ctx: CanvasRenderingContext2D, kind: ColumnIssue, x: number, y: number, step: number) {
  const c = theme.colors;
  ctx.fillStyle = kind === "edgeSpace" ? c.warningDot
    : kind === "formula" || kind === "validation" ? c.formulaError : c.muted;
  ctx.beginPath();
  ctx.arc(Math.round(x), y, Math.min(3, step / 3), 0, Math.PI * 2);
  ctx.fill();
}

/** 見出しの列 cols を、画面の clipLeft から clipRight のあいだに描く */
export function paintHeaders(
  ctx: CanvasRenderingContext2D,
  v: Readonly<PaintState>,
  cols: { first: number; last: number },
  clipLeft: number,
  clipRight: number,
  range: CellRange,
  allRows: boolean,
): void {
  const table = v.layout.table!;
  const c = theme.colors;
  const headerH = theme.headerHeight;
  const bandH = theme.columnNumberHeight;
  if (clipRight <= clipLeft) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipLeft, 0, clipRight - clipLeft, headerH);
  ctx.clip();
  ctx.fillStyle = c.headerBackground;
  ctx.fillRect(clipLeft, 0, clipRight - clipLeft, headerH);
  ctx.textBaseline = "middle";
  for (let col = cols.first; col < cols.last; col++) {
    const meta = table.columns[col];
    const x = v.layout.columnX(col);
    const w = v.layout.widths[col]!;
    if (col >= range.colStart && col < range.colEnd) {
      ctx.fillStyle = allRows ? c.headerSelected : c.selection;
      ctx.fillRect(x, 0, w, headerH);
    }
    if (!meta) continue;
    // 列番号（1から。Excel の A, B, C の代わり）
    ctx.font = theme.columnNumberFont;
    ctx.fillStyle = c.muted;
    ctx.textAlign = "center";
    const { number, center, width, marks, step } = headerMarks(ctx, v, col);
    ctx.fillText(number, center, bandH / 2, width);
    for (const mark of marks) drawMark(ctx, mark.kind, mark.cx, bandH / 2, step);
    const filterButton = v.layout.headerButtonRect(col);
    if (filterButton && headerButtonShown(v, col, filterButton)) {
      drawFilterButton(ctx, filterButton, isHovered(v, col, "filter"), isFiltered(v, col));
    }
    // 列名と型は、値の揃え方によらずすべて左揃え（読み始めの位置をそろえ、右端のボタンとぶつからないように）
    // 列名の左に型のアイコン（Power Query と同じ。言葉を使わず型を見せる）
    ctx.textAlign = "left";
    const textX = x + theme.cellPaddingX + TYPE_ICON_SPACE;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, w - 1, headerH);
    ctx.clip();
    drawTypeIcon(ctx, v.layout.typeIconRect(col)!, isHovered(v, col, "type"), typeIconKind(v, col), meta.format.currency);
    ctx.font = theme.headerFont;
    ctx.fillStyle = c.text;
    ctx.textBaseline = "middle";
    // ホバーで列名の省略位置が変わらないよう、非表示のときもボタンの手前までに収める。
    const textRight = (filterButton?.x ?? x + w) - 4 - 1;
    ctx.fillText(v.fitter.fit(ctx, meta.name, textRight - textX), textX, bandH + (headerH - bandH) / 2);
    ctx.restore();
  }
  ctx.strokeStyle = c.headerLine;
  ctx.beginPath();
  for (let col = cols.first; col < cols.last; col++) {
    const x = Math.round(v.layout.columnX(col) + v.layout.widths[col]!) - 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, headerH);
  }
  // 列番号の帯と列名の境目
  ctx.moveTo(clipLeft, bandH - 0.5);
  ctx.lineTo(clipRight, bandH - 0.5);
  ctx.stroke();
  ctx.restore();
  ctx.font = theme.font;
}

/** 集計行の列 cols を、画面の clipLeft から clipRight のあいだに描く。左に集計の名前、右に結果 */
export function paintSummary(
  ctx: CanvasRenderingContext2D,
  v: Readonly<PaintState>,
  cols: { first: number; last: number },
  clipLeft: number,
  clipRight: number,
): void {
  const table = v.layout.table!;
  const c = theme.colors;
  const top = v.layout.summaryTop();
  const h = theme.rowHeight;
  const pad = theme.cellPaddingX;
  if (clipRight <= clipLeft) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipLeft, top, clipRight - clipLeft, h);
  ctx.clip();
  ctx.fillStyle = c.headerBackground;
  ctx.fillRect(clipLeft, top, clipRight - clipLeft, h);
  ctx.textBaseline = "middle";
  const mid = top + h / 2;
  ctx.strokeStyle = c.line;
  ctx.beginPath();
  for (let col = cols.first; col < cols.last; col++) {
    const meta = table.columns[col];
    if (!meta) continue;
    const x = v.layout.columnX(col);
    const w = v.layout.widths[col]!;
    const xr = Math.round(x + w) - 0.5;
    ctx.moveTo(xr, top);
    ctx.lineTo(xr, top + h);
    const cell = summaryCell(v, col);
    if (!cell) {
      // 集計を選んでいない列は、マウスを乗せたときだけ薄く「集計」と出す（押せることが分かるように）
      if (col === v.summaryHoverCol) {
        ctx.font = `12px ${FONT_FAMILY}`;
        ctx.textAlign = "left";
        ctx.fillStyle = c.muted;
        ctx.fillText(msg.grid.summaryRow, x + pad, mid);
      }
      continue;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, top, w, h);
    ctx.clip();
    if (cell.excluded > 0 || cell.error !== undefined) drawErrorMark(ctx, x, top);
    ctx.font = theme.font;
    ctx.textAlign = "right";
    ctx.fillStyle = table.filter ? c.filteredRowNumber : c.text;
    ctx.fillText(v.fitter.fit(ctx, cell.text, w - pad * 2), x + w - pad, mid);
    // 集計の名前は、結果と重ならないときだけ出す
    ctx.font = `12px ${FONT_FAMILY}`;
    const labelW = ctx.measureText(cell.label).width;
    const textW = cell.text === "" ? 0 : (ctx.font = theme.font, ctx.measureText(cell.text).width);
    if (pad + labelW + 8 + textW <= w - pad) {
      ctx.font = `12px ${FONT_FAMILY}`;
      ctx.textAlign = "left";
      ctx.fillStyle = c.muted;
      ctx.fillText(cell.label, x + pad, mid);
    }
    ctx.restore();
  }
  ctx.stroke();
  // 表との境目は、見出しの下と同じ線
  ctx.strokeStyle = c.headerLine;
  ctx.beginPath();
  ctx.moveTo(clipLeft, top + 0.5);
  ctx.lineTo(clipRight, top + 0.5);
  ctx.stroke();
  ctx.restore();
}

/** 集計行の左端（行番号の欄）の「集計」。絞り込み中は絞り込んだ行番号と同じ色にする */
export function paintSummaryLabel(ctx: CanvasRenderingContext2D, v: Readonly<PaintState>): void {
  const c = theme.colors;
  const top = v.layout.summaryTop();
  const h = theme.rowHeight;
  const left = v.layout.rowNumberWidth;
  ctx.fillStyle = c.headerBackground;
  ctx.fillRect(0, top, left, h);
  // 縦のスクロールバーの下（集計行の右端）も同じ色にする
  ctx.fillRect(v.layout.width - theme.scrollbarSize, top, theme.scrollbarSize, h);
  ctx.strokeStyle = c.headerLine;
  ctx.beginPath();
  ctx.moveTo(0, top + 0.5);
  ctx.lineTo(left, top + 0.5);
  ctx.stroke();
  ctx.font = `12px ${FONT_FAMILY}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.fillStyle = v.layout.table!.filter ? c.filteredRowNumber : c.muted;
  ctx.fillText(msg.grid.summaryRow, left - theme.cellPaddingX, top + h / 2);
}
