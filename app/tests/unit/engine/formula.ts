import { EditError } from "../../../src/engine/workbook";

/** 予期した入力エラーだけを取り出す。他の例外はそのままテストを失敗させる。 */
export function editError(edit: () => void): string | null {
  try {
    edit();
    return null;
  } catch (e) {
    if (e instanceof EditError) return e.message;
    throw e;
  }
}
