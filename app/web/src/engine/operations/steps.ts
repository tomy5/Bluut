import type { ColumnMeta } from "../../shared/schema";
import type { TableColumn } from "../store/table";

/** 画面に出せるメッセージを持つ、操作のエラー */
export class EditError extends Error {
  constructor(
    message: string,
    readonly notInChoices = false,
  ) {
    super(message);
  }
}

/** 操作の1つの手順。いくつかをまとめて1つの「元に戻す」にする */
export type Step = { bytes?: number; undo(): void; redo(): void };

export function combine(steps: readonly Step[]): Step {
  return {
    bytes: steps.reduce((n, step) => n + (step.bytes ?? 0), 0),
    undo: () => {
      for (let i = steps.length - 1; i >= 0; i--) steps[i]!.undo();
    },
    redo: () => {
      for (const step of steps) step.redo();
    },
  };
}

/** 列の内容を履歴から戻しても、後から設定した幅・グループ化は維持する。
 * 型変更などで自動的に幅も変えたときは、その幅のままなら以前の幅に戻す。 */
export function restoreMeta(column: TableColumn, meta: ColumnMeta, autoWidth?: number, view = column.meta): void {
  const width = view.width === autoWidth ? meta.width : view.width;
  if (width === meta.width && view.hideRepeats === meta.hideRepeats) {
    column.meta = meta;
    return;
  }
  column.meta = { ...meta, width };
  if (view.hideRepeats === undefined) delete column.meta.hideRepeats;
  else column.meta.hideRepeats = view.hideRepeats;
}
