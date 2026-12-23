// Bluut の VS Code 拡張の宣言（package.json）と、拡張の一覧・設定に出る言葉（package.nls*.json）を作る。
// 言葉は i18n の表（msg.vscode）から作る（VS Code の nls は、既定が英語で、ほかの言語 を言語ごとのファイルに書く）。
// tools/packaging/vscodePackage.ts が、ビルドのときに使う

import de from "../shared/i18n/messages/de";
import it from "../shared/i18n/messages/it";
import ko from "../shared/i18n/messages/ko";
import es from "../shared/i18n/messages/es";
import en from "../shared/i18n/messages/en";
import fr from "../shared/i18n/messages/fr";
import { ja } from "../shared/i18n/messages/ja";
import zh from "../shared/i18n/messages/zh";
import type { Messages } from "../shared/i18n";

/** 拡張の名前（.vsix のファイル名にも使う） */
export const EXTENSION_NAME = "bluut-macro";

/** 拡張の宣言。言葉は %キー% で nls から引く */
export function extensionManifest(version: string): Record<string, unknown> {
  return {
    name: EXTENSION_NAME,
    displayName: "%displayName%",
    description: "%description%",
    version,
    publisher: "bluut",
    license: "Apache-2.0",
    repository: { type: "git", url: "https://github.com/tomy5/bluut" },
    icon: "icon.png",
    engines: { vscode: "^1.150.0" },
    categories: ["Debuggers", "Programming Languages"],
    main: "./extension.cjs",
    // 隣のマクロのコマンド（bluut.js）は ES モジュール。書いておかないと、Node が一度 CommonJS として読もうとして警告を出す
    // （拡張の本体は拡張子が .cjs なので、これに左右されない）
    type: "module",
    activationEvents: ["onDebugResolve:bluut", "onDebugInitialConfigurations"],
    contributes: {
      debuggers: [
        {
          type: "bluut",
          label: "%debuggerLabel%",
          languages: ["typescript"],
          configurationAttributes: {
            launch: {
              properties: {
                program: { type: "string", description: "%programDescription%", default: "${file}" },
                book: { type: "string", description: "%bookDescription%" },
                slow: { type: "number", description: "%slowDescription%", minimum: 0, maximum: 60000 },
              },
            },
          },
          initialConfigurations: [{ type: "bluut", request: "launch", name: "%launchName%", program: "${file}" }],
        },
      ],
      configuration: {
        title: "Bluut",
        properties: {
          // ここに書いたものは、権限を絞らずに動く。開いたフォルダの .vscode/settings.json で決められないよう、使う人の設定だけで効かせる
          "bluut.nodePath": { type: "string", scope: "machine", default: "", description: "%nodePathDescription%" },
        },
      },
    },
  };
}

const NLS_KEYS = ["displayName", "description", "debuggerLabel", "launchName", "programDescription", "bookDescription", "slowDescription", "nodePathDescription"] as const;

const nlsOf = (m: Messages) => Object.fromEntries(NLS_KEYS.map((k) => [k, m.vscode[k]]));

/** package.nls*.json のファイル名と内容（既定は英語） */
export function extensionNls(): Record<string, Record<string, string>> {
  return {
    "package.nls.json": nlsOf(en),
    "package.nls.ja.json": nlsOf(ja),
    "package.nls.zh-cn.json": nlsOf(zh),
    "package.nls.fr.json": nlsOf(fr),
    "package.nls.de.json": nlsOf(de),
    "package.nls.it.json": nlsOf(it),
    "package.nls.ko.json": nlsOf(ko),
    "package.nls.es.json": nlsOf(es),
  };
}

/** .vsix に入れる README（拡張の画面に出る） */
export function extensionReadme(): string {
  return [
    "# Bluut Macros",
    "",
    "Write Bluut macros in TypeScript and run them on a `.bluut` book with F5.",
    "",
    "1. Open a folder, create `my-macro.ts` and write `import type { Book } from \"bluut\";` then `export default function (book: Book): void { … }`.",
    "2. Press F5, then choose the book. The first time, choose “Bluut Macro” as the debugger. Types are checked first; breakpoints work, and a book open in Bluut in Chrome or Edge is reloaded after each step.",
    "3. Ctrl+F5 runs without the debugger.",
    "",
    "Requires Node 25 or later. Set `bluut.nodePath` in your user settings if `node` is not on the PATH. Workspace settings are ignored for it. Macros run without network access and can only write to the book.",
    "",
    "---",
    "",
    "# Bluut マクロ",
    "",
    "TypeScript で Bluut のマクロを書き、F5 で `.bluut` のブックに対して動かします。",
    "",
    "1. フォルダを開いて `督促.ts` などを作り、`import type { Book } from \"bluut\";` と `export default function (book: Book): void { … }` を書きます。",
    "2. F5 を押し、ブックを選びます。初めてのときは、デバッガーの選択で「Bluut マクロ」を選びます。型を確かめてから動き、ブレークポイントで止められます。Chrome・Edge の Bluut で開いているブックは、1手ごとに読み直されます。",
    "3. Ctrl+F5 では、デバッガーなしで動かします。",
    "",
    "Node 25 以上が要ります。PATH に node がなければ、ユーザー設定の `bluut.nodePath` に場所を書きます。ワークスペースの設定に書いても使われません。マクロは通信のできない環境で動き、書けるのはブックだけです。",
    "",
  ].join("\n");
}
