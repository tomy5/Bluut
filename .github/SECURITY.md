# セキュリティの方針 / Security Policy

## 脆弱性の報告 / Reporting a vulnerability

Frogel の脆弱性を見つけたら、公開の Issue には書かず、GitHub の **Private vulnerability reporting**（このリポジトリの「Security」タブ →「Report a vulnerability」）で知らせてください。報告は開発者だけが読みます。日本語でも英語でもかまいません。

- 受け取ったら、なるべく早く返事をします（個人で作っているので、数日かかることがあります）。
- 直したら、変更の履歴（[docs/CHANGELOG.md](../docs/CHANGELOG.md)）に書き、新しいバージョンを出します。報告した人の名前を載せるかは、報告した人に確かめます。

Please do not open a public issue. Use GitHub's **Private vulnerability reporting** (the "Security" tab of this repository → "Report a vulnerability"). Reports are read only by the maintainer, in Japanese or English. Frogel is maintained by one person, so a reply may take a few days. Fixes are listed in [docs/CHANGELOG.md](../docs/CHANGELOG.md) and released as a new version.

## サポートするバージョン / Supported versions

最新のバージョンだけを直します。古いバージョンを使っているときは、最新のバージョンに入れ替えてください。公開版（https://tomy5.github.io/frogel/ ）はいつも最新のビルドです。

Only the latest version receives fixes. The public site (https://tomy5.github.io/frogel/) always runs the latest build.

| バージョン / Version | サポート / Supported |
| --- | --- |
| 最新 / latest | ✅ |
| それより前 / older | ❌ |

## 守っていること / What Frogel does to protect data

- **データを外へ送らない**：アプリは、置いた場所（オリジン）とだけ通信します。開いたファイルの中身は、どのサーバーにも送りません。Content-Security-Policy で、ブラウザにもこれを守らせています。
- **ブラウザの中に業務データを残さない**：保存先は手元のファイルだけです（IndexedDB などには置きません）。
- **ブック内のコード**　自作関数は許可した構文だけを式に変換します。マクロは利用者が実行を確認したときだけ、通信やファイル操作の機能を持たない QuickJS（WebAssembly 版）で動かします。信頼できるマクロだけを実行してください。
- **同梱するもの**　React、TypeScript、QuickJS とその関連ライブラリ、フォントの Noto Sans Mono を同梱します。

- **No data leaves the browser**: the app only talks to the origin it is served from, and never sends file contents to any server. A Content-Security-Policy makes the browser enforce this.
- **No business data stored in the browser**: data is saved only to local files (not to IndexedDB or similar).
- Frogel converts **custom functions** into formula expressions using only supported TypeScript syntax. Macros run only after user confirmation, in QuickJS (WebAssembly) without network or file APIs. Only run macros you trust.
- The **bundled software** includes React, TypeScript, QuickJS, their dependencies and the Noto Sans Mono font.

くわしくは「企業で使うとき」（https://tomy5.github.io/frogel/docs/enterprise.html ）をご覧ください。
