# Bluut デスクトップ版

Apple Silicon 搭載 Mac と Windows x64 が対象です。ブラウザ版と同じ画面と計算エンジンを同梱します。

実行コードとその単体テストは [src/](src/)、ビルド・配布・検証の処理は [scripts/](scripts/) に置きます。実行コードを追加したら、Mac・Windows 共通の配布対象を [package.json](package.json) の `files` に追加します。

## ビルド

[開発環境](../README.md#開発環境と起動)を確認し、リポジトリのルートから実行します。

```sh
cd app/web
npm ci
npm run build
cd ../desktop
npm ci
npm test
```

`app/desktop/` で、配布形式に合わせて次のコマンドを実行します。共通画面や文書を変更したら、先に `app/web/` で `npm run build` を再実行します。

| コマンド | 出力先（リポジトリのルートから） | 更新方法 |
|---|---|---|
| `npm run package:mac` | `out/mac/build.noindex/Bluut.app` | 通知から手動で入れ替え |
| `npm run package:win` | `out/win-x64/nsis/Bluut-Setup-x64.exe` | 自動取得後に「再起動して更新」 |
| 同上 | `out/win-x64/portable/Bluut-Portable-x64.exe` | 通知から手動で入れ替え |

Mac は通常アドホック署名、Windows は未署名です。OS の設定によっては警告が出たり、実行を拒否されたりします。ビルドでは公開しません。

製品のバージョンは `app/web/package.json` で管理します。Mac 版と Windows 版はパッケージ作成時にこの番号を取り込みます。

### Mac でローカル版を入れ替えるとき

Spotlight に同じアプリが並ばないよう、ビルドしたアプリは `build.noindex` 内に置き、通常の起動には `/Applications/Bluut.app` を使います。

1. Bluut を終了し、旧版を `~/Library/Application Support/Bluut Backups/` に ZIP で保存します。同じバージョンのバックアップがある場合は上書きせず、日時などで区別します。
2. 一時フォルダに ZIP を展開し、旧版と内容が一致することと署名を確認してから、新版に入れ替えます。
3. インストール先のバージョンと署名を確認し、展開した一時ファイルと退避したアプリを片付けます。バックアップには ZIP だけを残します。

## 依存関係の確認

`app/desktop/` で `npm run check:deps` を実行すると、依存関係の不足、実行用の脆弱性、開発用を含む脆弱性を順に確認できます。CI と公開前の検査でも実行します。Windows 版の検証では、同梱したライブラリの名前と版をロックファイルと照合します。

- `overrides` で semver、tar、minimatch、plist を修正版に固定し、glob は @electron/asar 経由で更新しています。
- Windows 版は NSIS と単体 exe を使います。旧版の glob を必要とする Squirrel.Windows を導入しないため、このディレクトリの `.npmrc` で peer 依存の自動導入を止めています。`npm ls --all` が示す不足のうち、app-builder-lib 26.18.0 が要求する Squirrel.Windows だけを許容します。
- electron-builder や electron-updater の更新時は、不要になった指定を外し、通常の `npm ci` と監査、両 OS の配布版の検証をやり直します。

## 更新ファイルの作成

- Mac では `app/desktop/` で `python3 scripts/release-mac.py` を実行します。アプリの署名、機種、バージョンを圧縮前と展開後に確認し、`out/mac/Bluut-mac-arm64.zip` を作ります。環境変数 `BLUUT_SIGN_IDENTITY` に Developer ID Application 証明書を指定してビルドした場合は、事前に Apple の公証を受け、チケットを添付します。
- Windows では上記の exe 2つと、同時に生成した `nsis/latest.yml` を使います。ファイル名は変更しません。インストーラー全体を取得するため、差分用の blockmap は不要です。
- 公開の許可を得たら、アプリのバージョンと一致する GitHub Releases のタグ `vX.Y.Z` にそろえて添付し、安定版の Latest に指定します。配布物がない形式には通知されません。更新対象とバージョンは [配布とセキュリティ](../../docs/design/distribution.md#electron-版の更新) を参照してください。

## 統合担当の配布手順

Apple Silicon の Mac で両アプリの依存関係を準備し、リポジトリ直下で `node app/desktop/scripts/release.cjs` に以下の引数を付けて実行します。コミット、タグ付け、main への統合、push は[統合担当の手順](../../docs/development-guidelines.md#統合担当の手順)に従って別途行います。

| 引数 | 処理 |
| --- | --- |
| `prepare patch` | 変更のない作業ブランチで番号と変更履歴の日付を日本時間で更新。区切りの指示があれば `prepare minor` |
| `build` | バージョンと一致するタグのコミットで Web 版・VS Code 拡張・Mac 版を作成し、配布物2点のサイズと SHA-256 を `out/release.json` に記録 |
| `verify` | 同じ作業ディレクトリでタグ、コミット、ビルド、署名と配布物を再検査 |
| `publish --confirm=vX.Y.Z out/notes.md` | 公開許可を得た後、main で実行。確認済みの公開文を指定し、GitHub の main・タグ・テスト・Pages を照合。下書きに添付した全ファイルのサイズとハッシュを照合してから公開 |

Windows 版の作成を明示的に依頼された場合のみ、`build`、`verify`、`publish` の各コマンドの末尾に `--with-windows` を付けます。インストーラー、ポータブル版、更新情報も検査・公開します。

下書き作成後に検査が止まった場合は、下書きを公開せず、エラーになったファイルやコミットを確認します。

## 動作確認

[全件テスト](../../docs/development-guidelines.md#クラウドでの検査)で Windows 版を作成・検証します。配布版だけを検証するときは GitHub Actions の「デスクトップ配布版の検証」を手動で実行します。既定では Mac 版を作成します。Windows 版も依頼された場合だけ「Windows 版も作成して検証する」を選びます。配布物の公開は行いません。

CSV を開いた直後に日付が省略されず、手動で幅を合わせても列幅が変わらないことを確認します。セルを編集して .bluut に保存し、別の利用者設定で開き直して編集結果と日付の表示を確かめます。Windows ではインストーラー用と単体 exe 用の展開済みアプリを、それぞれ表示倍率 100%、125%、150% 相当で試します。

Mac 版は[統合担当の手順](../../docs/development-guidelines.md#統合担当の手順)に従って手元の Mac で、Windows 版は GitHub Actions で `npm test` を実行する。Electron の画面は起動せず、ファイル操作、画面の復元、ヘルプ、更新処理を確認する。公開前は配布対象の OS でアプリを起動し、以下も確認する。

- テスト用ブックの値を変更して保存し、再起動後に開き直して値とデータ型が一致することを確認する。
- テスト用の CSV と Excel ファイルを開き、上書きの確認をキャンセルすると元のファイルが変わらないことを確認します。
- Mac 版とポータブル版では通知を押すまでダウンロードが始まらず、押すと該当するリリースページが開くことを確認します。
- インストーラー版では更新取得後に通常終了しても適用されないこと、未保存のブックがある間は再起動できないこと、すべて保存してから「再起動して更新」を押すと新しいバージョンで起動することを確認します。
