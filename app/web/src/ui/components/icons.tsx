/**
 * ボタンのアイコン。基本は線だけの小さな SVG（24×24 の座標で描き、文字の色を使う）。
 * GitHub マーク以外は自前で描く。読み上げはボタンの文言か aria-label に任せる
 */
import type { ReactNode } from "react";

function Icon({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

type Props = { size?: number };

export function TableIcon({ size = 16 }: Props) {
  return (
    <Icon size={size}>
      <rect x="2.5" y="3.5" width="19" height="17" rx="2" />
      <path d="M3 9h18M3 15h18M10 9v11" />
    </Icon>
  );
}

/** 数式で定数を参照するときの波括弧 */
export function ConstantIcon({ size = 16 }: Props) {
  return (
    <Icon size={size}>
      <path d="M9 3Q6 3 6 6v3q0 3-3 3 3 0 3 3v3q0 3 3 3M15 3q3 0 3 3v3q0 3 3 3-3 0-3 3v3q0 3-3 3" />
    </Icon>
  );
}

/** ファイルから表へ取り込む */
export const ImportIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M9 9V4h12v16H9v-5M9 8h12M15 8v12M3 12h9m-3-3 3 3-3 3" />
  </Icon>
);

/** 開く：開いたフォルダ */
export const OpenIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M3 19V6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v2" />
    <path d="M3 19l3-8h15l-3 8z" />
  </Icon>
);

/** 新しいブック：プラスの付いた書類 */
export const NewBookIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
    <path d="M12 11v6M9 14h6" />
  </Icon>
);

/** ダウンロード：下向きの矢印 */
export const DownloadIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 4v11" />
    <path d="M7 10l5 5 5-5" />
    <path d="M5 20h14" />
  </Icon>
);

/** 保存：フロッピーディスク */
export const SaveIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
    <path d="M7 3v5h8V3" />
    <path d="M7 21v-7h10v7" />
  </Icon>
);

/** 名前を付けて保存：フロッピーディスクと鉛筆 */
export const SaveAsIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v3" />
    <path d="M7 3v5h8V3" />
    <path d="M7 21v-7h5" />
    <path d="M19.5 13.5l2 2L16 21h-2v-2z" />
  </Icon>
);

/** 元に戻す：左へ戻る矢印 */
export const UndoIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h11a5 5 0 0 1 0 10h-3" />
  </Icon>
);

export const GroupTableIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 9h18M10 9v11M3 14h7m7-2h-4l2 2.5-2 2.5h4" />
  </Icon>
);

export const GroupRefreshIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M20 10a8 8 0 0 0-14-4L4 9m0-6v6h6M4 14a8 8 0 0 0 14 4l2-3m0 6v-6h-6" />
  </Icon>
);

/** やり直す：右へ進む矢印 */
export const RedoIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M15 14l5-5-5-5" />
    <path d="M20 9H9a5 5 0 0 0 0 10h3" />
  </Icon>
);

/** 行を追加：横の線（行）とプラス */
export const AddRowIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="6" rx="1" />
    <path d="M12 14v6M9 17h6" />
  </Icon>
);

/** 行を削除：横の線（行）とバツ */
export const DeleteRowIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="6" rx="1" />
    <path d="M9.5 14.5l5 5M14.5 14.5l-5 5" />
  </Icon>
);

/** 重複を削除：同じ形の行が2つ並び、下の行に × */
export const RemoveDuplicatesIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="14" height="5" rx="1" />
    <rect x="3" y="12" width="10" height="5" rx="1" />
    <path d="M16 14l5 5M21 14l-5 5" />
  </Icon>
);

/** 最初の行を見出しにする */
export const PromoteHeadersIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="5" rx="1" fill="currentColor" />
    <path d="M3 12v7a1 1 0 0 0 1 1h3m10 0h3a1 1 0 0 0 1-1v-7M12 21v-9m-3 3 3-3 3 3" />
  </Icon>
);

/** 履歴に残す：しおり。現在の内容に印を付けて残す */
export const SnapshotIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M6 3h12v18l-6-4-6 4z" />
  </Icon>
);

/** 履歴：時計と、戻る向きの矢印 */
export const HistoryIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
    <path d="M12 7v5l3 2" />
  </Icon>
);

/** 履歴なしで保存：元の書類と、新しく作る白紙の写し */
export const CopyWithoutHistoryIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M5 16H3V3h11v2" />
    <path d="M9 8h8l4 4v9H9zM16 8v5h5" />
  </Icon>
);

/** 列を追加：縦の線（列）とプラス */
export const AddColumnIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="4" y="3" width="6" height="18" rx="1" />
    <path d="M17 9v6M14 12h6" />
  </Icon>
);

/** 列の設定：つまみの付いた調整バー */
export const GearIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M10.4 2h3.2l.6 2.5 1.6.7L18 3.9 20.1 6l-1.3 2.2.7 1.6 2.5.6v3.2l-2.5.6-.7 1.6 1.3 2.2-2.1 2.1-2.2-1.3-1.6.7-.6 2.5h-3.2l-.6-2.5-1.6-.7L6 20.1 3.9 18l1.3-2.2-.7-1.6-2.5-.6v-3.2l2.5-.6.7-1.6L3.9 6 6 3.9l2.2 1.3 1.6-.7Z" />
    <circle cx="12" cy="12" r="3.5" />
  </Icon>
);

export const ColumnSettingsIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
    <circle cx="15" cy="6" r="2" />
    <circle cx="9" cy="12" r="2" />
    <circle cx="17" cy="18" r="2" />
  </Icon>
);

export const PlusIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const MinusIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M5 12h14" />
  </Icon>
);

export const CloseIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Icon>
);

/** 削除：ごみ箱 */
export const TrashIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4 7h16" />
    <path d="M10 3h4" />
    <path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
    <path d="M10 11v6M14 11v6" />
  </Icon>
);

/** 操作を探す：コマンドの入力欄 */
export const CommandPaletteIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="2" y="4" width="20" height="16" rx="3" />
    <path d="m6 9 3 3-3 3M12 15h5" />
  </Icon>
);

/** 検索：虫めがね */
export const SearchIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-4.5-4.5" />
  </Icon>
);

/** 上に行を追加：プラスと、その下の横の線（行） */
export const AddRowAboveIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 4v6M9 7h6" />
    <rect x="3" y="14" width="18" height="6" rx="1" />
  </Icon>
);

/** 左に列を追加：プラスと、その右の縦の線（列） */
export const AddColumnLeftIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M7 9v6M4 12h6" />
    <rect x="14" y="3" width="6" height="18" rx="1" />
  </Icon>
);

/** 列を削除：縦の線（列）とバツ */
export const DeleteColumnIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="4" y="3" width="6" height="18" rx="1" />
    <path d="M14.5 9.5l5 5M19.5 9.5l-5 5" />
  </Icon>
);

/** 切り取り：はさみ */
export const CutIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="18" r="3" />
    <path d="M8.5 16L18 3M15.5 16L6 3" />
  </Icon>
);

/** コピー：重なった2枚の紙 */
export const CopyIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
  </Icon>
);

/** 貼り付け：クリップボード */
export const PasteIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3" />
    <rect x="9" y="2" width="6" height="4" rx="1" />
  </Icon>
);

/** 拡大：プラスの虫めがね */
export const ZoomInIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-5-5M11 8v6M8 11h6" />
  </Icon>
);

/** 縮小：マイナスの虫めがね */
export const ZoomOutIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-5-5M8 11h6" />
  </Icon>
);

/** 100%：四角の中の 1:1 */
export const ZoomResetIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 10l1.5-1v6M16 10l1.5-1v6M12 10.5v.01M12 13.5v.01" />
  </Icon>
);

/** すべての列をグループ化：同じ表示を2列に並べる */
export const HideRepeatsAllIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="2" y="3" width="20" height="18" rx="2" />
    <path d="M5.5 6.5h3M15.5 6.5h3M12 3v18" />
    <path d="M2 10h20M2 15.5h20" strokeWidth={1.5} />
  </Icon>
);

export const ActiveBandsIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7Z" fill="currentColor" fillOpacity=".18" stroke="none" />
    <path d="M9 2v5m6-5v5M9 17v5m6-5v5M2 9h5m-5 6h5m10-6h5m-5 6h5" />
    <rect x="9" y="9" width="6" height="6" rx="1" />
  </Icon>
);

/** 行の縞：枠の中の横長の帯が1つおきに塗られている */
export const RowStripesIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 9.33h18M3 14.67h18" />
    <path d="M4.5 10.8h15M4.5 12.4h15" strokeWidth={1.2} />
  </Icon>
);

/** 読み取り専用：閉じた錠前 */
export const LockIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </Icon>
);

/** 列の縞：枠の中の縦長の帯が1つおきに塗られている */
export const ColumnStripesIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16M15 4v16" />
    <path d="M10.6 5.5v13M12 5.5v13M13.4 5.5v13" strokeWidth={1.2} />
  </Icon>
);

/** 列の幅を合わせる：左右の線のあいだを、両端まで届く矢印 */
export const FitColumnsIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4 4v16M20 4v16" />
    <path d="M7.5 12h9" />
    <path d="M10 9l-3 3 3 3M14 9l3 3-3 3" />
  </Icon>
);

/** 列を固定：左の列を塗り、その右に太い境目の線を引いた表 */
export const FreezeColumnsIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M4.5 7.5h3M4.5 10.5h3M4.5 13.5h3M4.5 16.5h3" strokeWidth={1.2} />
    <path d="M9.5 4v16" strokeWidth={2.6} />
    <path d="M15.5 4v16" strokeWidth={1.2} />
  </Icon>
);

/** 行と列を入れ替え：縦から横へ曲がる、両端に矢じりの付いた矢印 */
export const TransposeIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M7 4v8a4 4 0 0 0 4 4h9" />
    <path d="M4 7l3-3 3 3" />
    <path d="M17 13l3 3-3 3" />
    <rect x="13" y="3" width="8" height="8" rx="1.5" strokeWidth={1.5} />
  </Icon>
);

/** 昇順で並べ替え：下向きの矢印と、上から短い→長い線 */
export const SortAscendingIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M7 4v16M3.5 16.5 7 20l3.5-3.5" />
    <path d="M13 6h3M13 12h5M13 18h7" />
  </Icon>
);

/** 複数の列で並べ替え：下向きの矢印と、まとまりの中にさらに並ぶ線（1つ目の列の中を2つ目の列で並べる） */
export const SortMultiIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M7 4v16M3.5 16.5 7 20l3.5-3.5" />
    <path d="M13 5h8M16 9.5h5M13 14.5h8M16 19h5" />
  </Icon>
);

/** 絞り込み */
export const FilterIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4 5h16l-6 7.5V19l-4-1.5v-5L4 5z" />
  </Icon>
);

/** すべて表示（絞り込みをやめる）：絞り込みのアイコンに斜線 */
export const FilterOffIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M7 5h13l-5 6.2M10 12.5v5l4 1.5v-4" />
    <path d="M3 3l18 18" />
  </Icon>
);

/** 降順で並べ替え：下向きの矢印と、上から長い→短い線 */
export const SortDescendingIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M7 4v16M3.5 16.5 7 20l3.5-3.5" />
    <path d="M13 6h7M13 12h5M13 18h3" />
  </Icon>
);

/** 言語：地球（丸と、経線・緯線） */
export const GlobeIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />
  </Icon>
);

/** このアプリについて：丸の中の i */
export const InfoIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v6M12 7.5v.01" />
  </Icon>
);

/** バージョン：「v1」と書いた角の丸い札（版の番号そのもの。値札の形は選択肢の型のアイコンと似ていたので 2026-12-12 にやめた） */
export const VersionIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="2.5" y="5" width="19" height="14" rx="3" />
    <path d="M6.5 9.5l2 5 2-5" />
    <path d="M14.5 10.2l1.8-1v6" />
  </Icon>
);

/** ショートカットキー：キーボード */
export const KeyboardIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="2" y="6" width="20" height="12" rx="2" />
    <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
  </Icon>
);

/** 関数一覧：開いた本と fx */
export const FormulaGuideIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
    <path d="M12.5 7.5H12a2 2 0 0 0-2 2V17M8 11h4" />
    <path d="M13.5 12.5l3 4M16.5 12.5l-3 4" />
  </Icon>
);

/** 桁区切り：大きなカンマ（丸い頭から左下へ細くなる、しずく形の塗り。16px でも見えるよう大きめに描く） */
export const ThousandsIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M15.8 9.5C15.8 14.5 13.5 18.5 9 20.2C11.2 17.8 12.3 15.6 12.3 13.3A3.8 3.8 0 1 1 15.8 9.5Z" fill="currentColor" stroke="none" />
  </Icon>
);

/** パーセント：大きな「%」（桁区切りのカンマと並べて、16px でも見えるように、丸を塗りつぶす） */
export const PercentIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="7" cy="7" r="2.8" fill="currentColor" stroke="none" />
    <circle cx="17" cy="17" r="2.8" fill="currentColor" stroke="none" />
    <path d="M18.5 4.5 5.5 19.5" strokeWidth={2.4} />
  </Icon>
);

/** 置換：虫めがねと、右下へ回る矢印 */
export const ReplaceIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="9" cy="9" r="5" />
    <path d="M16.5 16.5L13 13" />
    <path d="M14 20h5a2 2 0 0 0 2-2v-4" />
    <path d="M19 12l2 2 2-2" />
  </Icon>
);

/** 右向きの山形（開く前）。開いたら下向きにして使う */
export const ChevronRightIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M9 6l6 6-6 6" />
  </Icon>
);

/** 上向きの山形（リボンを隠す） */
export const ChevronUpIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M6 15l6-6 6 6" />
  </Icon>
);

export const ChevronDownIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M6 9l6 6 6-6" />
  </Icon>
);

/** 上向きの矢印（前を検索） */
export const ArrowUpIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 19V5" />
    <path d="M6 11l6-6 6 6" />
  </Icon>
);

/** 下向きの矢印（次を検索） */
export const ArrowDownIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 5v14" />
    <path d="M6 13l6 6 6-6" />
  </Icon>
);

/** 左パネル：枠の左に細い欄 */
export const SidebarIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </Icon>
);

export const PanelToggleIcon = ({ pointLeft, ...p }: Props & { pointLeft: boolean }) => (
  <Icon {...p}>
    <path d={pointLeft ? "M14 6l-6 6 6 6" : "M10 6l6 6-6 6"} />
  </Icon>
);

/** GitHub Octicons の mark-github-16（MIT、octicons-LICENSE.txt） */
export const GitHubIcon = ({ size = 16 }: Props) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656" />
  </svg>
);

/** 不具合を報告：虫 */
export const BugIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M8 10a4 4 0 0 1 8 0v5a4 4 0 0 1-8 0zM12 11v8M9 7L7 4M15 7l2-3M8 11H3M8 15l-4 3M16 11h5M16 15l4 3" />
  </Icon>
);

/** 画面の色（明るい）：太陽 */
export const SunIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Icon>
);

/** 画面の色（暗い）：月 */
export const MoonIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
  </Icon>
);

export const CustomFunctionsIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M3 20h1c2 0 3-1 3.5-4L9 8c.5-3 1.5-4 4-4h1M4 10h8M13 13l7 7M20 13l-7 7" />
  </Icon>
);

export const MacrosIcon = (p: Props) => (
  <Icon {...p}>
    <path d="m6 5-4 5 4 5m10-10 4 5-2 2M13 3 9 17M15 14v8l7-4z" />
  </Icon>
);

const macroPaths = {
  clearLog: "M3 4h15M3 9h8M3 14h3M13 20l-5-5L18 5l5 5-10 10zm0-10 5 5M13 20h9",
  edit: "M4 16 16 4l4 4L8 20l-5 1zM13 7l4 4",
  check: "M4 12l5 5L20 6",
  book: "M3 3h15v7M3 3v18h7M3 9h8M9 3v17M15 13l7 4-7 4z",
  run: "M6 4l14 8-14 8Z",
  stop: "M5 5h14v14H5Z",
  over: "M3 12a9 9 0 0 1 17-2m-5 1h6V5M11 17h2v2h-2z",
  into: "M12 3v11m-5-5 5 5 5-5M11 19h2v2h-2z",
  out: "M12 14V3m-5 5 5-5 5 5M11 19h2v2h-2z",
  clear: "M3 21 21 3M5 15A8 8 0 0 1 15 5M19 9a8 8 0 0 1-10 10",
  library: "M3 4h4v16H3zM10 4v16m4-15 4-1 4 15-4 1z",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5M14 3l-4 18",
  console: "M4 5l7 7-7 7m9-1h7",
  watch: "M9 3q-4 0-3 5t-4 4q5-1 4 4t3 5M15 3q4 0 3 5t4 4q-5-1-4 4t-3 5",
  stack: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  complete: "M3 21 15 9l-3-3L1 18zM18 2v6m-3-3h6M17 13v6m-3-3h6",
  issue: "M12 3 2 21h20zM12 10v4m0 3v.2",
} as const;

export function MacroIcon({ kind, size = 16 }: Props & { kind: keyof typeof macroPaths }) {
  return <Icon size={size}><path d={macroPaths[kind]} fill={kind === "run" || kind === "stop" ? "currentColor" : "none"} /></Icon>;
}
