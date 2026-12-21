import type { FunctionTrial, TrialResult } from "../../shared/functionTrial";
import { setLocale } from "../../shared/i18n";
import { functionErrors } from "../../shared/i18n/custom";
import { RowError } from "./compile";
import { compileFunctions } from "./custom";

// 下書きと入力値だけで試す。表のデータ・保存状態・履歴には触れない。
self.onmessage = async ({ data }: MessageEvent<FunctionTrial>) => {
  let result: TrialResult;
  try {
    await setLocale(data.locale);
    const fn = (await compileFunctions(data.source)).get(data.name);
    if (!fn || fn.info.params.length !== data.args.length ||
      fn.info.params.some((p, i) => typeof data.args[i] !== p.type)) throw new Error(functionErrors().mismatch);
    const value = fn.evaluate(data.args);
    result = value instanceof RowError ? { error: value.message } : { value: JSON.stringify(value) };
  } catch (error) {
    result = { error: error instanceof Error ? error.message : functionErrors().syntax };
  }
  self.postMessage(result);
};
