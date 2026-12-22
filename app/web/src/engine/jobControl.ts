/** 検索・絞り込み・重複検査・健康診断が、処理の合間に中断と進捗を扱うための契約 */
export type JobControl = {
  /** true ならやめる（操作が中止された、表が変わった） */
  shouldStop(): boolean;
  /** ほかのメッセージに順番を譲る */
  pause(): Promise<void>;
  onProgress?(done: number, total: number): void;
};
