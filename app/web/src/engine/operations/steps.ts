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
export type Step = { undo(): void; redo(): void };

export function combine(steps: readonly Step[]): Step {
  return {
    undo: () => {
      for (let i = steps.length - 1; i >= 0; i--) steps[i]!.undo();
    },
    redo: () => {
      for (const step of steps) step.redo();
    },
  };
}
