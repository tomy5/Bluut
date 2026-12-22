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
