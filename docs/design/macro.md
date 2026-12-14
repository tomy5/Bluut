# マクロ

[設計書の目次へ](README.md#目次)

## ブック内のマクロ

「操作」タブの「マクロ」で TypeScript のコードを編集する。「実行」または F5 で確認画面を開き、「実行する」を選んだときだけ入力欄のコードを動かす。ブックを開いてもマクロは実行しない。

名前のない新規マクロや編集中の変更も試せるように、実行とコードの保存を分ける。実行してもブック内のマクロは追加・更新されない。コードを残すには、名前を付けて「ブックに反映」を押し、ブックを .frogel 形式で保存する。

```ts
function main(book: Book): void {
  for (const name of book.tableNames) {
    console.log(summary(name, book.table(name).rowCount));
  }
}

function summary(name: string, rows: number): string {
  return name + ": " + rows;
}
```

ブック内のマクロでは `Book` 型をそのまま使える。`main` が実行の入口で、`import` と `export` は不要。同じマクロ内に補助関数を定義して `main` から呼び出せる。上の例では `summary` でテーブル名と行数を1行の文字列にまとめる。従来の `import type { Book } from "frogel";` と `export default function` を使ったマクロも実行できる。

- 1ブックに32件まで。[マクロ名とソース](../../app/src/engine/scripts.ts)の上限はそれぞれ64、64,000 UTF-16 コード単位。名前はブック内で重複できない
- [型検査](../../app/src/macro/checkMacro.ts)はコードの変更時と実行時に、現在のブックの型定義を使って行う。入口は同期関数で、読み込めるのは `frogel` の型だけ
- [実行環境](../../app/src/macro/runtime.ts)は Worker 内の QuickJS（WebAssembly 版）。[マクロ API](#api) とログ出力を提供し、DOM・外部通信・ファイルへのアクセスは提供しない。実行時間は3秒、QuickJS のメモリは64 MiB まで
- [ブックのコピー](../../app/src/engine/workbook.ts)に対して操作する。エラー、制限超過、中止のいずれかでコピーを破棄する。成功して変更を反映したときだけ、それまでの「元に戻す」「やり直す」の記録を消す。[履歴の時点](files.md#履歴の時点)は残る。ファイルへの保存は利用者が行う

`console.log` に渡した値は空白で区切り、呼び出しごとに改行する。コンソールには一時停止時と終了時にそれまでの出力を表示する。中止やエラーでも出力は残す。出力は改行を含めて16,384文字までで、超えると実行を中断する。

### 元のブックとの接続

[マクロの編集画面](screen.md#自作関数とマクロの編集)は開いたときのブックにだけ接続する。元のブックを閉じたときや別のブックに切り替えたとき、編集画面の外でマクロの定義が変わったときは接続を解除する。別のブックへの誤反映や古い定義での上書きを防ぐため、接続が切れた画面では反映と実行を無効にする。入力内容はコピーできる。

ブックの変更処理中はマクロの反映と実行を止める。マクロの実行中は一時停止中も含め、元の表での編集を止める。実行開始時のコピーを反映するときに、途中の編集が失われるのを防ぐ。

### ブレークポイントと変数ウォッチ

入口の関数内で、ブロック（`{ }`）に直接含まれる文の開始行を停止位置にできる。`if` や `for` のブロック内も対象とする。補助関数やコールバックの内部は対象外とする。

指定した文の実行直前に一時停止し、その位置から参照できる引数と宣言済みの変数を最大100件、値は先頭512文字まで自動表示する。オブジェクトは概要だけを示す。上の例で `console.log` の行に設定すると、テーブルごとに停止して `name` の値を確認できる。

「再開」または F5 で処理を続ける。停止中の待ち時間は実行時間の上限に含めない。「中止」を選んだ場合は停止までの変更もブックに反映しない。

## 外部のマクロ

VS Code 拡張またはターミナルから TypeScript ファイルを実行し、手元の .frogel を直接更新する。実行手順は[サンプル](../../site/samples/macros/README.md)を参照。

### 決めたこと

実行方法によって、途中で停止したときに残るデータが異なる。**どの方法でも実行前にブックをコピーしておく。**

| 実行方法 | ファイルの更新 | 途中で停止した場合 |
| --- | --- | --- |
| 通常の `run` | 成功時に変更があれば一括更新 | 元のブックを維持 |
| `run --slow`・`debug` | 変更操作のたびに書き戻す | 反映済みの変更は残る。[実行前のバックアップで復旧する](#1手ずつ動かす) |

- 編集、入力補完、型の診断、検索、Git 連携は VS Code に任せ、専用エディターは設けない
- 実行処理と API・型定義を CLI に集約し、VS Code 拡張から同じコマンドを呼び出す
- マクロの言語は TypeScript に限定し、実行前にブックの型定義と照合する。存在しない列の参照や、数値列への文字列の代入を検出するため
- マクロの通信とファイルアクセスを制限する。通信制限に必要な Node.js 25 以上を要求する。デバッグ時の制限は [debug](#debug) を参照
- 書き戻し先は .frogel に限定する。CSV・Excel では列の型などが失われるため
- マクロ実行はアプリの「元に戻す」の対象外。ブックを読み直すと[操作の取り消し記録](files.md#元に戻す)は失われる。ファイルに保存済みの[履歴の時点](files.md#履歴の時点)は、[操作ごとの書き戻し](../../app/src/cli/frogel.ts)でも引き継ぐ

### API

src/macro/api.ts が、Workbook の上に、マクロに渡す Book・Table・Column を作る。Workbook やテーブルの id は、外に見せない。

- 列をまとめて読み書きする。values と setValues
- 行は、表示順の位置で 0 から数える。絞り込みによらず、すべての行を見る
- 書き込みは、Workbook のマクロ用の操作と sortRows を使う。setColumnValues・appendRows・deleteRowsAt・addTableWithColumns
- エンジンの EditError は、MacroError にして出す
- 変えたものの数を MacroStats で数え、終わったあとに知らせる

### 値

src/macro/values.ts で変える。

| 型 | マクロでの値 |
| --- | --- |
| 数値・通貨 | number |
| テキスト | string。空の文字は、空値にする |
| 選択肢 | 選択肢の名前 |
| 真偽値 | boolean |
| 日付・日時 | "2026-12-06"、"2026-12-06 09:30:15"。ミリ秒があれば .250 まで |
| 時刻 | "09:30"、"09:30:15"、"09:30:15.250" |
| 空値 | null |

書くときは型を確かめ、合わなければ、列・行・直し方を添えた MacroError で止める。日付・日時・時刻は、ISO の形だけを受け付ける。

### 型定義

src/macro/frogelTypes.ts が作る。

| ファイル | 中身 |
| --- | --- |
| frogel.d.ts | API の型。`declare module "frogel"` |
| book.d.ts | ブックから作る、表と列の型。`interface Tables` に書き足す。選択肢は名前の和、計算列は読むだけの `Computed<T>` |

- 1行目に API の番号 MACRO_API_VERSION を書く
- 説明の文は、今の言語で書く。i18n の macroTypes
- lib は ES2022 だけにし、DOM・Node の型を出さない。fetch・fs などは型の誤りになる。console だけは宣言する

### コマンド

src/cli/frogel.ts。`npm run macro -- init|types|run|debug` で使う。VS Code の拡張は setup も使う。

- Vite で dist-cli/frogel.js にまとめてから動かす。設定は vite.cli.config.ts。エンジンは拡張子なしで import しているので、Node でそのままは動かせないため
- パスは、打った場所の INIT_CWD から数える
- 言葉は LC_ALL・LC_MESSAGES・LANG・OS の言語の順で決める。FROGEL_LANG でも決められる

### run の流れ

1. .ts 以外のファイルと、`@ts-ignore`・`@ts-nocheck`・`@ts-expect-error` のあるフォルダを断る
2. ブックを開き、フォルダ内の型定義が古ければ通知する
3. 一時フォルダに、今のブックの型定義と、マクロの形を確かめる check.ts を書き、tsc を流す。設定は COMPILER_OPTIONS で、フォルダの tsconfig.json は使わない。strict に加えて noUncheckedIndexedAccess と、Node がそのまま動かせる書き方だけを許す erasableSyntaxOnly・verbatimModuleSyntax を使う。誤りは「ファイル:行:列」に直して並べる
4. 子プロセスを `node --permission` で起こす。読めるのは dist-cli・マクロのフォルダ・ブック、書けるのは一時フォルダだけ。通信・子プロセス・ワーカーは使えない。Node 25 以上が要る
   - 環境変数は、動かすのに要るものだけを渡す。言葉・時刻帯・一時フォルダ・ターミナルの色など。一覧は src/cli/childEnv.ts で、tsc の子にも同じものを渡す。型の上では使えなくても、動いているマクロからは `process.env` が見え、トークンなどをブックやターミナルに出せるため。渡さないものを並べる作りは、知らない名前が漏れるので採らない
   - Windows では、Node が PATH・USERNAME などを自動で足すとされる。これらは見えるものと考える。Windows では確かめていない
   - マクロのフォルダは、丸ごと読める。隣の .ts を読み込むのに要るため。秘密のファイルを、マクロと同じフォルダに置かない
5. 子が .ts を import し、既定の書き出しを呼ぶ。async でもよい。誤りは、スタックからマクロの行と列を探して出す
6. 変えたものがあれば、子が一時フォルダに .frogel を書く。親がブックと同じフォルダに写してから、rename で置き換える。何も変わらなければ書き戻さない

### 1手ずつ動かす

`run … --slow <ミリ秒>` と `debug` は、ブックを変える操作を1回し終えるたびに、子がブックへ直接書き戻す。macroBook の onChange。1手と数えるのは setValues・addRows・deleteRows・sort・replaceRows・addTable の6つ。アプリは開いている .frogel の変更に気づいて読み直すので、画面が1手ずつ変わる。

- ブレークポイントで止まっているあいだは、Promise が進まない。書き出しは待たずに、writeFrogelSync と writeZipSync で行う。1手ごとは、速さを優先して圧縮しない
- 「<ブック>.macro-step」に書いてから、rename で置き換える。アプリが書きかけを読まないようにするため。子に許す書き込みは、その2つのファイルと一時フォルダだけ
- --slow は Atomics.wait で待つ
- 最後まで動いたら、親が圧縮したブックで置き換える

実行前に親プロセスが `<名前>.before.frogel` を作る。既存のバックアップを上書きしないよう、同名のファイルがあれば実行を中止する。正常終了時は削除し、途中で書き戻した後に停止した場合はバックアップを残して復旧手順を示す。バックアップは .gitignore で管理対象から除外する。

### debug

子に `--allow-inspector --inspect-brk=127.0.0.1:9230` を足し、最初の行で止まってデバッガーを待つ。ポートは DEBUG_PORT。

- 権限制限下でデバッガーを接続するには `--allow-inspector` が必要になる
- **デバッグ中は同じ端末上の別のプログラムも接続でき、通信やファイルの制限が効かなくなるおそれがある。** ブレークポイントとステップ実行を使う `debug` に限ってポートを開き、実行前に警告する
- ポートが使われていれば、子を起こす前に止める
- Node は .ts の型を空白に置き換えて動かす。ソースマップなしで、ブレークポイントの行が合う
- 通信を制限した子プロセスには VS Code の自動接続が使えない。NODE_OPTIONS は渡さず、指定ポートへのアタッチ構成を使う

`init` は .vscode/launch.json も書く。作るのは frogelTypes.ts の launchJson で、あれば書き換えない。F5 で debug を動かす「Frogel：マクロをデバッグ」と、`--slow 800` の構成を入れる。コマンドのある app/ とブックの場所は、init のときの実パスを書く。

## VS Code の拡張

マクロの .ts ファイルを開いて F5 を押し、一覧から対象ブックを選択する。実行コマンドを拡張に同梱しているため、リポジトリの取得やフォルダごとの初期設定は不要。

コードは src/vscode/。デバッガーの種類 `frogel` の DebugConfigurationProvider だけを持ち、デバッグアダプターは持たない。

### F5 の流れ

1. launch.json がなくても、開いているファイルが .ts なら、frogel の構成を補う。resolveDebugConfiguration
2. ブックを選ぶ。bookPicker.ts
3. `setup <フォルダ> <ブック>` で、型定義を書く。tsconfig.json・package.json は、なければ書く。VS Code の候補のもとになる
4. 「Frogel マクロ」のターミナルに、コマンドの出力を流す。F5 は `debug`、Ctrl+F5 は `run`。launch.json に slow があれば --slow を付ける
5. F5 なら、127.0.0.1:9230 が開くのを待ち、node の「つなぐ」構成を vscode.debug.startDebugging で始める。frogel の構成は、undefined を返して終える

- 2 からは resolveDebugConfigurationWithSubstitutedVariables で行う。ここで種類を node に変えて返すと、VS Code が node のデバッガーを用意しないまま始めようとして止まる
- 型エラーなどでポートが開く前にコマンドが終了した場合は、ターミナルに出力した理由を確認するよう案内する
- 初めてのフォルダに launch.json がなければ、Frogel の構成だけのものを書く。次からは、デバッガーの選択が出ない

### ブックの一覧

ブック一覧は、現在のマクロで使ったブック、他のマクロで使ったブック、同じフォルダの .frogel、「ほかのファイルを選ぶ…」の順に表示する。利用履歴は globalState に最大10件保存する。実パスで重複を除き、存在しないファイルは表示しない。

アプリで開いている .frogel は、ブラウザがファイルの場所をページに渡さないので、一覧に出せない。同じファイルを選べば、アプリが読み直す。

### Node

マクロは、VS Code の中の Node ではなく、外の Node で動かす。通信を止める権限の仕組みを使うため。25 以上が要る。設定 `frogel.nodePath` で決め、空なら PATH の node を使う。見つからない・古いときは、理由を出す。

`frogel.nodePath` は、ユーザー設定とリモートの設定でだけ効く。宣言の scope を machine にしている。ここに書いたプログラムは、マクロと違って権限を絞らずに動く。ワークスペースの設定で決められると、もらったフォルダを開いて F5 を押しただけで、フォルダの作り手が選んだプログラムが動いてしまうため。

Node は、src/vscode/nodePath.ts で PATH を探し、絶対パスで起こす。名前だけで起こすと、Windows では PATH より先に今のフォルダが探され、マクロと同じフォルダの node.exe が動き得るため。PATH の中の相対パスと、設定に書いた相対パスは使わない。Windows では確かめていない。

### 止め方

src/vscode/commands.ts の Session が実行中のコマンドを1つに制限する。再実行時は直前のコマンドが終了するまで待つ。

- SIGINT・SIGTERM・SIGHUP を受けたら子プロセスも終了させ、後処理を行う。子プロセスが残ってデバッグ用ポートが開いたままになるのを防ぐ
- Windows には合図がないので、taskkill /T で子ごと止める。Node と同じ理由で、システムフォルダの taskkill.exe を絶対パスで起こす。片付けができず、一時フォルダと写しが残る。Windows では確かめていない
- 1手も書き戻さないうちに止めたら、写しは消す。書き戻したあとなら残す
- 写しが残ったブックを動かすときは、「元に戻してから動かす」「今の状態から動かす」を聞く。extension.ts の settleBackup と、src/cli/backup.ts
- 使う人が止めたときは、失敗の知らせを出さない
- 停止対象はターミナル単位で管理する。ターミナルを閉じた通知が遅れて届いても、次のコマンドを誤って終了させないため

### 型の確かめ

VS Code に入っている TypeScript を使い、コマンドに FROGEL_TSC で渡す。場所は `vscode.env.appRoot` の extensions/node_modules/typescript/lib/typescript.js。拡張には入れない。入れると、.vsix が OS ごとに分かれ、大きくなるため。

- VS Code にはライブラリだけがあり、tsc.js は入っていない。コマンドは `node -e` で executeCommandLine を呼ぶ。引数と出力は tsc と同じ
- TypeScript 6 は、空の `--types` を受け付けない。空の一覧の設定は渡さない

### 言葉

VS Code の言語から選び、コマンドにも FROGEL_LANG で渡す。文言は i18n の `vscode` の節。拡張の一覧・設定に出る package.nls*.json は、ビルドのときに src/vscode/manifest.ts が i18n の表から作る。既定は英語。

### ビルドと配り方

`npm run vscode:package` が、app/release/frogel-macro-<バージョン>.vsix を作る。scripts/vscodePackage.ts。

- 拡張は、vite.vscode.config.ts で CommonJS の extension.cjs にする。コマンドの frogel.js と、宣言・nls・README・LICENSE・NOTICE・アイコンをまとめる
- .vsix は ZIP なので、エンジンの writeZipSync で作る。src/vscode/vsix.ts。node_modules は入れない
- @vscode/vsce は署名用の @vscode/vsce-sign に依存する。この依存関係がライセンス方針に合わないため採用しない
- インストールには `code --install-extension <.vsix>` または VS Code の「VSIX からのインストール…」を使う。配布先は Releases。マーケットプレイスへの掲載はマクロ API が安定してから検討する

### マクロと拡張のテスト

| テスト | 確かめること |
| --- | --- |
| src/macro/api.test.ts・frogelTypes.test.ts | 読み書き・型の止め方・行・テーブル・型定義 |
| tests/unit/macro/macro-cli.test.ts | まとめたコマンドを通しで動かす。書き戻し・誤り・通信と書き込みが止まること・setup・FROGEL_TSC・途中で止めたときの片付け・サンプルのマクロの結果 |
| tests/unit/samples/macroSample.test.ts | site/samples/macros/ のブックと型定義 |
| src/cli/backup.test.ts | 写しで戻す・写しを消す |
| src/vscode の bookPicker・commands・manifest・vsix のテスト | 一覧の順・止め方・全対応言語の宣言がそろうこと・.vsix の中身 |
| bench/macro.bench.ts | 100万行×20列の、列の読み書きの速さ |

VS Code 上で拡張を起動する自動テストはない。[F5 の流れ](#f5-の流れ)は手動で確認する。
