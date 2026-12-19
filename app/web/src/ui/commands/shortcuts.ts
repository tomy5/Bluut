// ショートカットキーの定義と、画面に出すときの書き方。
//
// 割り当ての決まり：
// - Mac の ⌘ は Windows の Ctrl、⌥ は Alt にあたる
// - ブラウザが使っていてページから止められないキー（⌘N・⌘T・⌘W・⇧⌘N、⌥⌘←→（タブの切り替え）、
//   ⌥⌘I・⌥⌘J・⌥⌘C（開発者ツール）など）は使わない
// - 行（ぎょう）は G、列（れつ）は R。Shift を足すと削除
// - 列を左右へ移すのは ⇧⌥⌘←→（⌥⌘←→ はブラウザのタブの切り替えなので、Shift を足す）
// - 並べ替えは O（order）。Shift を足すと逆（降順）。複数の列で並べ替えるのは ⇧⌥⌘S（S は sort。O は昇順・降順で埋まっていて、
//   ⇧⌘O は Chrome のブックマークマネージャーなので使わない。⌥⌘S はダウンロードなので Shift を足す）
// - 絞り込みは ⇧⌘L（Excel・Google スプレッドシートと同じ）
// - 検索は ⌘F、置換は ⌥⌘F（Windows は Ctrl+H）、次・前へは ⌘G・⇧⌘G（Windows は F3・Shift+F3）。VSCode と同じ
// - 今日の日付は ;、今の日時は :（Excel の Ctrl+;・Ctrl+: と同じキー。2026-12-09 に開発者が決めた）。Windows は Ctrl+;・Ctrl+:。
//   Mac は ⌥⌘;・⌥⌘:（⌘; は日本語キーボードの拡大（⌘+）と重なるので ⌥ を足す）。Windows では Ctrl+; を拡大に使わない。
//   「:」は日本語キーボードでは1つのキー（位置は Quote）、英語キーボードでは Shift+;。Windows は入った文字（e.key）で見て
//   Shift は問わない。Mac は ⌥ で文字が変わるので、キーの位置（日本語の Quote か、英語の Shift+Semicolon）で見る
// - 最後の行まで続きを入れるのは ⌘D（Excel・Google スプレッドシートの「下へコピー」と同じキー。ブラウザのブックマークは止める）
// - テーマの切り替えは ⇧⌥⌘D（D は Dark。⌥⌘D は Mac の Dock の表示・非表示なので Shift を足す）
// - 行と列を入れ替えた表示は ⇧⌥⌘X（X は縦と横が交わる形。⌥⌘X は切り取りの ⌘X と押し間違えやすいので Shift を足す）
// - ⌥ を押すと Mac では e.key が別の文字（⌥G →「©」）になるので、文字のキーは e.code（キーの位置）で見る

import { msg } from "../../shared/i18n";

export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export type Shortcut = {
  /** 文字・数字のキーは e.code（"KeyN"、"Digit0"）、矢印などは e.key（"ArrowDown"）。keys に複数書けば、どれでもよい */
  keys: readonly string[];
  /** Mac は ⌘、Windows は Ctrl */
  mod?: boolean;
  alt?: boolean;
  shift?: boolean;
  /** Shift を押していてもいなくてもよい（「:」のように、キーボードによって Shift が要る文字） */
  anyShift?: boolean;
  /** Mac だけで使う（Windows では windows のキーだけ） */
  macOnly?: boolean;
  /** 画面に出すときのキーの書き方（keys[0] が "Quote" でも「:」と出すときなど） */
  label?: string;
  /** ほかに合うキー（キーボードによって押し方が違う文字など）。画面には出さない */
  also?: readonly ShortcutKeys[];
  /** Windows だけで使う別のキー（やり直す：Ctrl+Y） */
  windows?: ShortcutKeys;
};
type ShortcutKeys = Omit<Shortcut, "windows" | "also">;

export const SHORTCUTS = {
  commandPalette: { keys: ["KeyK"], mod: true },
  find: { keys: ["KeyF"], mod: true },
  replace: { keys: ["KeyF"], mod: true, alt: true, windows: { keys: ["KeyH"], mod: true } },
  findNext: { keys: ["KeyG"], mod: true, windows: { keys: ["F3"] } },
  findPrevious: { keys: ["KeyG"], mod: true, shift: true, windows: { keys: ["F3"], shift: true } },
  openSample: { keys: ["KeyN"], mod: true, alt: true, shift: true },
  open: { keys: ["KeyO"], mod: true },
  newBook: { keys: ["KeyN"], mod: true, alt: true },
  save: { keys: ["KeyS"], mod: true },
  saveAs: { keys: ["KeyS"], mod: true, shift: true },
  download: { keys: ["KeyS"], mod: true, alt: true },
  undo: { keys: ["KeyZ"], mod: true },
  redo: { keys: ["KeyZ"], mod: true, shift: true, windows: { keys: ["KeyY"], mod: true } },
  cut: { keys: ["KeyX"], mod: true },
  copy: { keys: ["KeyC"], mod: true },
  paste: { keys: ["KeyV"], mod: true },
  addRowsAbove: { keys: ["KeyA"], mod: true, alt: true, shift: true },
  addRows: { keys: ["KeyG"], mod: true, alt: true },
  deleteRows: { keys: ["KeyG"], mod: true, alt: true, shift: true },
  removeDuplicates: { keys: ["KeyU"], mod: true, alt: true, shift: true },
  promoteHeaders: { keys: ["KeyP"], mod: true, alt: true, shift: true },
  dataCheck: { keys: ["KeyH"], mod: true, alt: true, shift: true },
  addColumnsLeft: { keys: ["KeyL"], mod: true, alt: true, shift: true },
  addColumns: { keys: ["KeyR"], mod: true, alt: true },
  deleteColumns: { keys: ["KeyR"], mod: true, alt: true, shift: true },
  customFunctions: { keys: ["KeyF"], mod: true, alt: true, shift: true },
  macros: { keys: ["KeyM"], mod: true, alt: true, shift: true },
  columnSettings: { keys: ["KeyE"], mod: true, alt: true },
  textPanel: { keys: ["KeyP"], mod: true, alt: true },
  moveColumnsLeft: { keys: ["ArrowLeft"], mod: true, alt: true, shift: true },
  moveColumnsRight: { keys: ["ArrowRight"], mod: true, alt: true, shift: true },
  sortAscending: { keys: ["KeyO"], mod: true, alt: true },
  sortDescending: { keys: ["KeyO"], mod: true, alt: true, shift: true },
  sortMulti: { keys: ["KeyS"], mod: true, alt: true, shift: true },
  filter: { keys: ["KeyL"], mod: true, shift: true },
  fillDown: { keys: ["KeyD"], mod: true },
  insertToday: { keys: ["Semicolon"], mod: true, alt: true, macOnly: true, windows: { keys: ["Semicolon"], mod: true } },
  insertNow: {
    keys: ["Quote"],
    mod: true,
    alt: true,
    macOnly: true,
    label: ":",
    also: [{ keys: ["Semicolon"], mod: true, alt: true, shift: true, macOnly: true }],
    windows: { keys: [":"], mod: true, anyShift: true },
  },
  newTable: { keys: ["KeyT"], mod: true, alt: true },
  previousTable: { keys: ["ArrowUp"], mod: true, alt: true },
  nextTable: { keys: ["ArrowDown"], mod: true, alt: true },
  moveTableUp: { keys: ["ArrowUp"], mod: true, alt: true, shift: true },
  moveTableDown: { keys: ["ArrowDown"], mod: true, alt: true, shift: true },
  zoomIn: {
    keys: ["Equal", "NumpadAdd"],
    mod: true,
    macOnly: true,
    windows: { keys: ["Equal"], mod: true, label: "=" },
    also: [{ keys: ["Equal", "Semicolon"], mod: true, anyShift: true, macOnly: true }],
  },
  zoomOut: { keys: ["Minus", "NumpadSubtract"], mod: true },
  zoomReset: { keys: ["Digit0", "Numpad0"], mod: true },
  toggleTheme: { keys: ["KeyD"], mod: true, alt: true, shift: true },
  transpose: { keys: ["KeyX"], mod: true, alt: true, shift: true },
  toggleSidebar: { keys: ["Digit1"], mod: true, alt: true },
  togglePanelCollapsed: { keys: ["Digit2"], mod: true, alt: true },
  activeBands: { keys: ["KeyX"], mod: true, alt: true },
  rowStripes: { keys: ["Digit3"], mod: true, alt: true },
  columnStripes: { keys: ["Digit4"], mod: true, alt: true },
  addSnapshot: { keys: ["Digit1"], mod: true, alt: true, shift: true },
  snapshots: { keys: ["Digit2"], mod: true, alt: true, shift: true },
  copyWithoutHistory: { keys: ["Digit3"], mod: true, alt: true, shift: true },
  about: { keys: ["Digit4"], mod: true, alt: true, shift: true },
  formulaGuide: { keys: ["Digit5"], mod: true, alt: true, shift: true },
  shortcutList: { keys: ["Digit6"], mod: true, alt: true, shift: true },
  github: { keys: ["Digit7"], mod: true, alt: true, shift: true },
  reportBug: { keys: ["Digit8"], mod: true, alt: true, shift: true },
  version: { keys: ["Digit9"], mod: true, alt: true, shift: true },
  thousands: { keys: ["Digit5"], mod: true, alt: true },
  percent: { keys: ["Digit6"], mod: true, alt: true },
  fitColumns: { keys: ["Digit7"], mod: true, alt: true },
  freezeColumns: { keys: ["Digit8"], mod: true, alt: true },
  hideRepeatsAll: { keys: ["Digit0"], mod: true, alt: true },
  newConstant: { keys: ["KeyK"], mod: true, alt: true, shift: true },
  toggleRibbon: { keys: ["F1"], mod: true },
} as const satisfies Record<string, Shortcut>;

export type ShortcutId = keyof typeof SHORTCUTS;

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

// Excel の挿入は Mac でも Control。日本語配列の「＋」は Shift+; で入力する。
export const INSERT_SHORTCUT = IS_MAC ? "⌃⇧+" : "Ctrl+Shift++";
export function matchesInsertShortcut(e: KeyLike, mac = IS_MAC): boolean {
  if (!e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.code === "NumpadAdd" || e.key === "+") return true;
  // Mac の日本語配列では Control と併用しても「＋」の文字が届くとは限らない。
  // Windows の英語配列では Ctrl+Shift+; が日時入力なので区別する。
  return e.shiftKey && (e.code === "Equal" || (mac && (e.code === "Semicolon" || e.key === ";")));
}

function matchesOne(e: KeyLike, s: ShortcutKeys, mac: boolean): boolean {
  if (s.macOnly && !mac) return false;
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (mod !== !!s.mod || e.altKey !== !!s.alt || (!s.anyShift && e.shiftKey !== !!s.shift)) return false;
  return s.keys.some((k) => k === e.code || k === e.key);
}

/** キーの押し方がショートカットに合うか */
export function matchesShortcut(e: KeyLike, s: Shortcut, mac = IS_MAC): boolean {
  if (matchesOne(e, s, mac) || s.also?.some((a) => matchesOne(e, a, mac))) return true;
  return !mac && s.windows !== undefined && matchesOne(e, s.windows, mac);
}

const KEY_LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Equal: "+",
  Minus: "-",
  Semicolon: ";",
  Backspace: "⌫",
  Enter: "Enter",
};

function keyLabel(key: string): string {
  if (KEY_LABELS[key]) return KEY_LABELS[key];
  if (key.startsWith("Key")) return key.slice(3);
  if (key.startsWith("Digit")) return key.slice(5);
  return key;
}

/** 画面に出す書き方。Mac は「⌥⌘N」、Windows は「Ctrl+Alt+N」 */
export function formatShortcut(s: Shortcut, mac = IS_MAC): string {
  const target = !mac && s.windows ? s.windows : s;
  const key = target.label ?? keyLabel(target.keys[0]!);
  if (mac) return `${target.shift ? "⇧" : ""}${target.alt ? "⌥" : ""}${target.mod ? "⌘" : ""}${key}`;
  return [target.mod ? "Ctrl" : "", target.alt ? "Alt" : "", target.shift ? "Shift" : "", key].filter(Boolean).join("+");
}

/** ボタンの名前にキーを添える形：「保存（⌘S）」 */
export function withShortcut(label: string, id: ShortcutId): string {
  return msg.common.withKey(label, formatShortcut(SHORTCUTS[id]));
}

/** メニューのツールチップにはキーだけを表示する。説明と使えない理由は読み上げ用に渡す。 */
export function shortcutTip(id: ShortcutId | undefined): string | undefined {
  return id ? formatShortcut(SHORTCUTS[id]) : undefined;
}

/** アイコンだけのボタンの説明：1行目に名前とキー、2行目に説明。押せないときは説明を理由に置き換える */
export function iconButtonTip({ name, reason, note, shortcut }: { name: string; reason?: string | null | undefined; note?: string | undefined; shortcut?: ShortcutId | undefined }): string {
  const first = shortcut ? withShortcut(name, shortcut) : name;
  if (reason) return `${first}\n${reason}`;
  return note !== undefined && note !== name ? `${first}\n${note}` : first;
}
