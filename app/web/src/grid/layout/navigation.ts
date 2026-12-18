import type { Cell } from "./selection";

type Key = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;
type Move = { dRow: number; dCol: number; extend: boolean; toData: boolean };
type Action = Move | "tab" | "enter" | "copy" | "cut" | "undo" | "redo" | "all" | "menu" |
  "clear" | "toggle" | "blocked" | "consume" | null;

/**
 * 非編集中のキーを操作に変換する。null は入力欄やブラウザに任せ、consume は何もせずキーだけを受け取る。
 * 移動は画面上の向きで指定し、行列を入れ替えた表示では元の表の座標に変換する。
 */
export function gridKey(e: Key, transposed: boolean, page: number): Action {
  const mod = e.metaKey || e.ctrlKey;
  const { key, shiftKey } = e;
  if (mod && !e.altKey) {
    const k = key.toLowerCase();
    if (k === "c") return "copy";
    if (k === "a") return "all";
    if (k === "x") return "cut";
    if (k === "z") return transposed ? "blocked" : shiftKey ? "redo" : "undo";
    if (k === "y" && e.ctrlKey) return transposed ? "blocked" : "redo";
  }
  if (key === "ContextMenu" || (key === "F10" && shiftKey)) return transposed ? "consume" : "menu";

  const move = (down: number, right: number, toData = false, extend = shiftKey): Move => ({
    dRow: transposed ? right : down,
    dCol: transposed ? down : right,
    extend,
    toData: transposed || toData,
  });
  const step = mod ? Infinity : 1; // 選択範囲の端で止める
  switch (key) {
    case "ArrowDown": return move(step, 0, mod);
    case "ArrowUp": return move(-step, 0, mod);
    case "ArrowRight": return move(0, step, mod);
    case "ArrowLeft": return move(0, -step, mod);
    case "PageDown": return move(page, 0);
    case "PageUp": return move(-page, 0);
    case "Home": return move(mod ? -Infinity : 0, -Infinity, true);
    case "End": return move(mod ? Infinity : 0, Infinity, true);
    case "Tab":
      if (transposed) return move(0, shiftKey ? -1 : 1, true, false);
      return mod || e.altKey ? null : "tab";
    case "Enter":
      if (mod || e.altKey) return "consume";
      return transposed ? move(shiftKey ? -1 : 1, 0, true, false) : "enter";
    case "Delete":
    case "Backspace": return "clear";
    case "F2": return transposed ? "blocked" : null;
    case " ": return mod ? null : "toggle";
    default: return null;
  }
}

export type TabRun = { originCol: number; at: Cell };

/** 別のセルに移ったあとで、以前の Tab 開始位置に戻らないようにする。 */
export function tabOrigin(run: TabRun | null, anchor: Cell): number | null {
  return run && run.at.row === anchor.row && run.at.col === anchor.col ? run.originCol : null;
}
