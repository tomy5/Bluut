// 元に戻す／やり直し。操作ごとに「戻す」「やり直す」の手順を記録する。

export type Command = {
  /** 画面に出す操作の名前（例：セルの編集） */
  label: string;
  /** 操作のために保持するデータの推定バイト数。小さな設定や手順は省略。 */
  bytes?: number;
  undo(): void;
  redo(): void;
  /**
   * 内容を変えない操作（空の行・列・テーブルを足す・消すだけ）。保存するときに空のものは消すので、
   * こういう操作だけなら「保存していない変更」に数えない
   */
  neutral?: boolean;
  /** 空行を保存する場合だけ、空行の増減も変更として数える。 */
  changesRows?: boolean;
  /** 既存の1セルだけを編集した場合の物理行。並べ替え・絞り込み後の表示位置とは異なる。 */
  cellEdit?: { slot: number; columnId: string; blankChanged: boolean };
};

export const HISTORY_LIMIT = 100;

export const HISTORY_BYTES = 256 * 1024 * 1024;

export class History {
  /** 容量で古い操作を除いた直後に、戻せる件数を画面に知らせる。 */
  capacityDrop: number | undefined;

  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  /** 操作ごとに付ける番号（内容を変えた操作を見分けるため） */
  private ids = new WeakMap<Command, number>();
  private nextId = 1;
  /** 上限を超えて捨てた操作のうち、内容を変えた、いちばん新しいものの番号（なければ 0）。捨てた操作はもう戻せないので、内容に残り続ける */
  private droppedMark = 0;
  private droppedRowsMark = 0;

  /** 操作をしたあとに呼ぶ。やり直しの記録は消える */
  push(command: Command): void {
    this.ids.set(command, this.nextId++);
    this.undoStack.push(command);
    // Undo/Redo は同じ操作を移すだけ。新規追加時には redo が空になるので、
    // 合計は最大101件の undo を足すだけで求まる。直前の操作だけは必ず残す。
    this.redoStack = [];
    this.capacityDrop = undefined;
    let bytes = this.undoStack.reduce((n, item) => n + (item.bytes ?? 0), 0);
    while (this.undoStack.length > 1 && (this.undoStack.length > HISTORY_LIMIT || bytes > HISTORY_BYTES)) {
      const dropped = this.undoStack.shift()!;
      bytes -= dropped.bytes ?? 0;
      if (dropped.changesRows) this.droppedRowsMark = this.ids.get(dropped)!;
      if (!dropped.neutral) this.droppedMark = this.ids.get(dropped)!;
      if (this.undoStack.length < HISTORY_LIMIT) {
        this.capacityDrop = this.undoStack.length;
      }
    }
  }

  undo(): Command | null {
    const command = this.undoStack.pop();
    if (!command) return null;
    this.capacityDrop = undefined;
    command.undo();
    this.redoStack.push(command);
    return command;
  }

  redo(): Command | null {
    const command = this.redoStack.pop();
    if (!command) return null;
    command.redo();
    this.undoStack.push(command);
    return command;
  }

  /** 次に元に戻す操作（取り出さない） */
  get nextUndo(): Command | null {
    return this.undoStack.at(-1) ?? null;
  }

  /** 次にやり直す操作（取り出さない） */
  get nextRedo(): Command | null {
    return this.redoStack.at(-1) ?? null;
  }

  get undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  /**
   * 今の状態までにした、内容を変えた操作のうち、いちばん新しいものの番号（なければ 0）。
   * 記録に残っていなければ、上限を超えて捨てた操作の番号を返す（捨てた操作の変更も内容に残っているため）。
   * 記録は上から積む・取り出すだけなので、この番号が同じなら、内容を変えた操作の並びも同じ（内容が同じ）と言える
   */
  contentMark(includeBlankRows = false): number {
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      const command = this.undoStack[i]!;
      if (!command.neutral || (includeBlankRows && command.changesRows)) return this.ids.get(command)!;
    }
    return includeBlankRows ? Math.max(this.droppedMark, this.droppedRowsMark) : this.droppedMark;
  }

  /** 復旧したコピーを通常の保存が済むまで未保存とし、復旧前の操作には戻さない。 */
  markIrreversible(): void {
    this.clear();
    this.droppedMark = this.nextId++;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.droppedMark = 0;
    this.droppedRowsMark = 0;
    this.capacityDrop = undefined;
  }
}
