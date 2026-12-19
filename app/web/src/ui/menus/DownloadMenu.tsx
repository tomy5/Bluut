import type { ReactNode } from "react";
import { msg } from "../../shared/i18n";
import { RibbonDropdown } from "./RibbonDropdown";

export type DownloadFormat = "bluut" | "xlsx" | "csv" | "tsv";

type Option = { value: DownloadFormat; title: string; detail: string; disabled: boolean };

/**
 * リボンの「ダウンロード」。マウスを当てるかフォーカスを移すと、形式（Bluut・Excel・CSV・TSV）のメニューを出す
 * （Google スプレッドシートの「ダウンロード」のように）。選ぶとすぐダウンロードする。
 * ボタンの上で ↓・Enter・Space を押すとメニューの最初の項目へ移り、↑↓ で選び、Esc でボタンへ戻る
 */
export function DownloadMenu({
  icon,
  title,
  disabledReason,
  bookName,
  tableName,
  openNow,
  onOpened,
  onChoose,
}: {
  icon: ReactNode;
  /** ボタンのショートカットキー */
  title: string;
  /** 使えない理由。あればメニューを開かず、押すと理由を出す */
  disabledReason: string | null;
  /** ブックの名前。名前のないブック（新しいブック）は null */
  bookName: string | null;
  /** 開いているテーブル。ないときは CSV・TSV を選べない */
  tableName: string | null;
  /** true ならメニューを開いて最初の項目へ移り、onOpened を呼ぶ（ショートカットキーから。タブを切り替えた直後でもよい） */
  openNow: boolean;
  onOpened: () => void;
  onChoose: (format: DownloadFormat) => void;
}) {
  const noTable = tableName === null ? msg.commands.reasons.noTable : null;
  const options: Option[] = [
    {
      value: "bluut",
      title: msg.download.bluutTitle,
      detail: msg.download.bluutDetail(bookName),
      disabled: false,
    },
    {
      value: "xlsx",
      title: msg.download.xlsxTitle,
      detail: msg.download.xlsxDetail(bookName),
      disabled: false,
    },
    {
      value: "csv",
      title: msg.download.csvTitle,
      detail: noTable ?? msg.download.csvDetail(tableName ?? ""),
      disabled: noTable !== null,
    },
    {
      value: "tsv",
      title: msg.download.tsvTitle,
      detail: noTable ?? msg.download.tsvDetail(tableName ?? ""),
      disabled: noTable !== null,
    },
  ];

  return (
    <RibbonDropdown
      hover
      icon={icon}
      label={msg.download.button}
      menuLabel={msg.download.formats}
      title={title}
      description={msg.ribbon.downloadNote}
      disabledReason={disabledReason}
      options={options}
      openNow={openNow}
      onOpened={onOpened}
      onChoose={onChoose}
    />
  );
}
