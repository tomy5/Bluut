// 操作（commands の id）のうち、表の状態によって止めるものと、検索の欄の中でも使えるもの

/** 行と列を入れ替えた表示のあいだ止める操作（値・列・並び・絞り込みの条件・表の設定を変えるもの） */
export const TRANSPOSED_BLOCKED = new Set([
  "undo",
  "redo",
  "cut",
  "paste",
  "insertToday",
  "insertNow",
  "fillDown",
  "fillBlanks",
  "decodeUrls",
  "addRows",
  "addRowsAbove",
  "deleteRows",
  "removeDuplicates",
  "promoteHeaders",
  "dataCheck",
  "customFunctions",
  "macros",
  "addColumns",
  "addColumnsLeft",
  "deleteColumns",
  "moveColumnsLeft",
  "moveColumnsRight",
  "renameColumn",
  "hideRepeatsAll",
  "thousands",
  "percent",
  "sortAscending",
  "sortDescending",
  "sortMulti",
  "filter",
  "filterByCell",
  "clearFilter",
  "reapplyFilter",
  "advancedFilter",
  "replace",
  "columnSettings",
  "fitColumns",
  "freezeColumns",
  "rowStripes",
  "columnStripes",
  "chooseSummary",
]);

/**
 * 集計表と通常の読み取り専用テーブルで共通して止める操作（値・行・列を変えるもの）。見た目だけの操作（絞り込み・グループ化・縞模様・集計行）と、
 * 元に戻す・やり直す（エンジンが、読み取り専用のテーブルを変える操作だけを止める）は止めない
 */
export const GROUP_BLOCKED = new Set([
  "cut",
  "paste",
  "insertToday",
  "insertNow",
  "fillDown",
  "fillBlanks",
  "decodeUrls",
  "addRows",
  "addRowsAbove",
  "deleteRows",
  "removeDuplicates",
  "promoteHeaders",
  "addColumns",
  "addColumnsLeft",
  "deleteColumns",
  "moveColumnsLeft",
  "moveColumnsRight",
  "renameColumn",
  "thousands",
  "percent",
  "replace",
  "columnSettings",
]);

// 集計表では結果を並べ替えられる。通常の読み取り専用テーブルでは行順も保護する。
export const READ_ONLY_BLOCKED = new Set([...GROUP_BLOCKED, "sortAscending", "sortDescending", "sortMulti"]);

/** 検索の欄の中でも使える操作 */
export const FIND_COMMANDS: ReadonlySet<string> = new Set(["find", "replace", "findNext", "findPrevious"]);
