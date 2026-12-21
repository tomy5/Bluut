import { typedUsage, type FunctionSignature } from "../../shared/functionInfo";
import { Modal } from "../components/Modal";
import { INSERT_SHORTCUT, IS_MAC, SHORTCUTS, formatShortcut, type ShortcutId } from "../commands/shortcuts";
import { canSaveToFiles } from "../files/localFile";
import { guideFunctions } from "../../shared/formula/formulaGuide";
import { locale, msg } from "../../shared/i18n";
import { RichText } from "../components/RichText";

/** ヘルプの画面（どの窓を開いているか） */
export type HelpPage = "about" | "version" | "shortcuts" | "formula";

/** 人に紹介するためのページ（site/about/。ビルドで about/ に載る。日本語の画面では日本語版、ほかの言語では英語版） */
const INTRO_URL = "https://tomy5.github.io/bluut/about/";
const introUrl = () => (locale === "ja" ? INTRO_URL : `${INTRO_URL}en/`);
/** 変更の履歴（docs/CHANGELOG.md。GitHub で読める形で開く） */
const CHANGELOG_URL = "https://github.com/tomy5/bluut/blob/main/docs/CHANGELOG.md";

/** キーの書き方の {mod} を、Mac では ⌘、ほかでは Ctrl+ にする */
const withMod = (keys: string) => keys.replace("{mod}", IS_MAC ? "⌘" : "Ctrl+");

function CloseFooter({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className="btn primary" onClick={onClose}>
      {msg.help.close}
    </button>
  );
}

/** 「バージョン」：バージョンの番号・ビルドした日とコミット・番号の付け方（1.0.0 から正式版）・変更の履歴。言葉は言語ごと（日本語はバージョン、中国語は版本、英語・フランス語は Version） */
export function VersionDialog({ onClose }: { onClose: () => void }) {
  const h = msg.help;
  const { version, date, commit, released } = __APP_BUILD__;
  return (
    <Modal title={h.versionTitle} closeOnOutside onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help" data-testid="app-version">
        <p className="help-lead">
          <RichText text={h.versionLine(version)} />
        </p>
        {!released && <p data-testid="version-after">{h.versionAfter(version)}</p>}
        <p className="help-version">{h.versionBuild(date, commit)}</p>
        <p>
          <RichText text={h.changelog(CHANGELOG_URL)} />
        </p>
      </div>
    </Modal>
  );
}

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const h = msg.help;
  const base = import.meta.env.BASE_URL;
  return (
    <Modal title={msg.commands.about} closeOnOutside onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help">
        <p className="help-lead">{h.aboutLead}</p>
        <p className="help-version">Bluut {__APP_BUILD__.version} · Apache License 2.0</p>
        <div className="about-links">
          <a href={introUrl()} target="_blank" rel="noopener noreferrer">{h.aboutIntro}</a>
          <a href={`${base}docs/`} target="_blank" rel="noopener noreferrer">{h.handbook}</a>
          <a href={`${base}licenses.txt`} target="_blank" rel="noopener noreferrer">{h.licenseTitle}</a>
        </div>
      </div>
    </Modal>
  );
}

/** ショートカットキーの一覧に出す操作（並べる順。名前は一覧用の訳とリボンの表示名を使う） */
const SHORTCUT_ORDER: ShortcutId[] = [
  "commandPalette", "find", "replace", "findNext", "findPrevious", "newBook", "open", "openSample", "save", "saveAs", "download",
  "addSnapshot", "snapshots", "copyWithoutHistory",
  "undo", "redo", "cut", "copy", "paste",
  "addRowsAbove", "addRows", "deleteRows", "removeDuplicates", "dataCheck", "promoteHeaders",
  "addColumnsLeft", "addColumns", "deleteColumns", "columnSettings", "customFunctions", "macros",
  "textPanel", "moveColumnsLeft", "moveColumnsRight", "sortAscending", "sortDescending", "sortMulti", "filter", "fillDown",
  "insertToday", "insertNow", "toggleTheme", "transpose", "toggleRibbon",
  "thousands", "percent", "fitColumns", "freezeColumns", "hideRepeatsAll",
  "toggleSidebar", "togglePanelCollapsed", "rowStripes", "columnStripes", "activeBands", "newTable", "newConstant", "previousTable", "nextTable",
  "moveTableUp", "moveTableDown", "zoomIn", "zoomOut", "zoomReset",
  "about", "formulaGuide", "shortcutList", "github", "reportBug", "version",
];

/** キーと説明の表（表の上・左のテーブルの一覧） */
function KeyTable({ caption, rows }: { caption: string; rows: readonly (readonly string[])[] }) {
  return (
    <table className="help-table">
      <caption>{caption}</caption>
      <tbody>
        {rows.map(([keys, what]) => (
          <tr key={keys}>
            <td>
              <kbd>{withMod(keys!)}</kbd>
            </td>
            <td>{what}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** ショートカットキーの一覧 */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const h = msg.help;
  const labels = {
    ...h.shortcutLabels,
    openSample: msg.ribbon.openSample,
    addSnapshot: msg.ribbon.addSnapshot,
    snapshots: msg.ribbon.snapshots,
    copyWithoutHistory: msg.ribbon.copyWithoutHistory,
    thousands: msg.ribbon.thousands,
    percent: msg.ribbon.percent,
    fitColumns: msg.ribbon.fitColumns,
    freezeColumns: msg.ribbon.freezeColumns,
    hideRepeatsAll: msg.ribbon.hideRepeatsAll,
    newConstant: msg.app.newConstant,
    about: msg.commands.about,
    formulaGuide: msg.commands.formulaGuide,
    shortcutList: msg.ribbon.shortcutList,
    github: msg.commands.github,
    reportBug: msg.commands.reportBug,
    version: msg.commands.version,
    addRowsAbove: msg.commands.addRowsAbove,
    addColumnsLeft: msg.commands.addColumnsLeft,
    removeDuplicates: msg.ribbon.removeDuplicates,
    dataCheck: msg.dataCheck.name,
    promoteHeaders: msg.commands.promoteHeaders,
    customFunctions: msg.scripts.functions,
    macros: msg.scripts.macros,
  };
  const directSave = canSaveToFiles();
  return (
    <Modal title={msg.ribbon.shortcutList} wide closeOnOutside onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help">
        <p className="help-lead">
          <RichText text={h.shortcutsLead(formatShortcut(SHORTCUTS.commandPalette))} />
        </p>
        <div className="help-columns">
          <table className="help-table">
            <caption>{h.shortcutsOperations}</caption>
            <tbody>
              <tr><td>{msg.app.insertRowAbove} / {msg.app.insertColumnLeft}</td><td><kbd>{INSERT_SHORTCUT}</kbd></td></tr>
              {/* 直接保存できないときは、名前を付けて保存のキーも形式選択を開く */}
              {SHORTCUT_ORDER.filter((id) => id !== (directSave ? "download" : "saveAs")).map((id) => (
                <tr key={id}>
                  <td>{!directSave && id === "save" ? msg.ribbon.downloadBluutTitle : labels[id]}</td>
                  <td>
                    <kbd>{formatShortcut(SHORTCUTS[id])}</kbd>
                    {id === "download" && <><br /><kbd>{formatShortcut(SHORTCUTS.saveAs)}</kbd></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <KeyTable caption={h.shortcutsGrid} rows={h.gridKeys} />
          <KeyTable caption={h.shortcutsList} rows={h.listKeys} />
        </div>
      </div>
    </Modal>
  );
}

/** 書き方・説明・例と結果の表（計算の記号と、関数の分類ごと） */
export function FormulaGuideDialog({ onClose, signatures }: { onClose: () => void; signatures: FunctionSignature[] }) {
  const groups = guideFunctions();
  const custom = signatures.map(fn => ({ name: fn.name, usage: typedUsage(fn), description: fn.description }));
  const h = msg.help;
  return (
    <Modal title={msg.commands.formulaGuide} wide closeOnOutside onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help" data-testid="formula-guide">
        <p><a href={`${import.meta.env.BASE_URL}docs/formulas.html`} target="_blank" rel="noopener noreferrer">{h.formulaReference}</a></p>
        {(custom.length ? [{ title: msg.scripts.functions, entries: custom }, ...groups] : groups).map((group) => (
          <table key={group.title} className="help-table formula-guide">
            <caption>{group.title}</caption>
            <thead>
              <tr>
                <th scope="col">{h.formulaHeadUsage}</th>
                <th scope="col">{h.formulaHeadDescription}</th>
              </tr>
            </thead>
            <tbody>
              {group.entries.map((entry) => (
                <tr key={entry.name}>
                  <td><code>{entry.usage}</code></td>
                  <td>{entry.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </Modal>
  );
}
