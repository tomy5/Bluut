# マクロ

[設計書の目次へ](README.md#目次)

## ブック内のマクロ

「開発」タブの「マクロ」で TypeScript のコードを編集する。「実行」または F5 で確認画面を開き、「実行する」を選んだときだけ入力欄のコードを動かす。ブックを開いてもマクロは実行しない。

名前のない新規マクロや編集中の変更も試せるように、実行とコードの保存を分ける。実行してもブック内のマクロは追加・更新されない。コードを残すには、名前を付けて「ブックに反映」を押し、ブックを .bluut 形式で保存する。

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

ブック内のマクロでは `Book` 型をそのまま使える。`main` が実行の入口で、`import` と `export` は不要。同じマクロ内に補助関数を定義して `main` から呼び出せる。上の例では `summary` でテーブル名と行数を1行の文字列にまとめる。従来の `import type { Book } from "bluut";` と `export default function` を使ったマクロも実行できる。

- 1ブックに32件まで。[マクロ名とソース](../../app/web/src/engine/scripts.ts)の上限はそれぞれ64、64,000 UTF-16 コード単位。名前はブック内で重複できない
- [型検査](../../app/web/src/macro/checkMacro.ts)はコードの変更時と実行時に、現在のブックの型定義を使って行う。入口は同期関数で、読み込めるのは `bluut` の型だけ。保存済みのブックでは旧モジュール名も同じ型として扱う
- [実行環境](../../app/web/src/macro/runtime.ts)は Worker 内の QuickJS（WebAssembly 版）。[マクロ API](#api) とログ出力を提供し、DOM・外部通信・ファイルへのアクセスは提供しない。実行時間は3秒、QuickJS のメモリは64 MiB まで
- [ブックのコピー](../../app/web/src/engine/workbook.ts)に対して操作する。エラー、制限超過、中止のいずれかでコピーを破棄する。成功して変更を反映したときだけ、それまでの「元に戻す」「やり直す」の記録を消す。[履歴の時点](files.md#履歴の時点)は残る。ファイルへの保存は利用者が行う

`console.log` に渡した値は空白で区切り、呼び出しごとに改行する。コンソールには一時停止時と終了時にそれまでの出力を表示する。中止やエラーでも出力は残す。出力は改行を含めて16,384文字までで、超えると実行を中断する。

### コード補完とライブラリ

編集中は[専用の Worker](../../app/web/src/macro/hintsWorker.ts) が TypeScript の構文と型を検査し、補完候補を返す。実行時と[型定義・検査設定](../../app/web/src/macro/language.ts)を共有する。解析にはソースとテーブル・列の定義を使い、セルの値は渡さない。実行時には入口の関数や読み込みの制限も検査する。

[ライブラリ](../../app/web/src/ui/dialogs/MacroLibrary.tsx)は利用者が保存したマクロ名とコードだけを端末の `localStorage` に記録する。読み込むと新規の下書きになる。同名のマクロがブックにある場合は名前を空にする。ライブラリを更新・削除してもブック内のコードは変えない。

### 元のブックとの接続

[マクロの編集画面](screen.md#ユーザー定義関数とマクロの編集)は開いたときのブックにだけ接続する。別のブックに切り替えたとき、編集画面の外でマクロの定義が変わったときは接続を解除する。別のブックへの誤反映や古い定義での上書きを防ぐため、接続が切れた画面では反映と実行を無効にする。入力内容はコピーできる。

ブックの変更処理中はマクロの反映と実行を止める。マクロの実行中は一時停止中も含め、元の表での編集を止める。実行開始時のコピーを反映するときに、途中の編集が失われるのを防ぐ。

### ブレークポイントと変数ウォッチ

入口の関数と、名前で直接呼び出すトップレベルの同期関数で、ブロック（`{ }`）に直接含まれる文の開始行を停止位置にできる。`if` や `for` のブロック内も対象とする。コールバックや別名経由の呼び出しは対象外とする。

F10 と F11 で開始すると、実行確認後に最初の文で止まる。停止中の F10 は呼び出し先を実行して戻った先へ進み、F11 は呼び出し先の中にも入る。明示的なブレークポイントはどちらでも優先する。[停止位置の挿入](../../app/web/src/macro/breakpoints.ts)はデバッグ実行時に限り、QuickJS 内で実行状態を保持する。

指定した文の実行直前に一時停止し、その位置から参照できる引数と宣言済みの変数を最大100件、値は先頭512文字まで自動表示する。配列と通常のオブジェクトは各5項目、2階層まで表示し、取得用の getter は呼び出さない。上の例で `console.log` の行に設定すると、テーブルごとに停止して `name` の値を確認できる。

「再開」または F5 で処理を続ける。停止中の待ち時間は実行時間の上限に含めない。「中止」を選んだ場合は停止までの変更もブックに反映しない。

## 外部のマクロ

VS Code 拡張またはターミナルから TypeScript ファイルを実行し、手元の .bluut を直接更新する。実行手順は[サンプル](../../site/samples/macros/README.md)を参照。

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
- 書き戻し先は .bluut に限定する。CSV・Excel では列の型などが失われるため
- マクロ実行はアプリの「元に戻す」の対象外。ブックを読み直すと[操作の取り消し記録](files.md#元に戻す)は失われる。ファイルに保存済みの[履歴の時点](files.md#履歴の時点)は、[操作ごとの書き戻し](../../app/web/src/cli/bluut.ts)でも引き継ぐ

### API

src/macro/api.ts が、Workbook の上に、マクロに渡す Book・Table・Column を作る。Workbook やテーブルの id は、外に見せない。

- 列をまとめて読み書きする。values と setValues
- 行は、表示順の位置で 0 から数える。絞り込みによらず、すべての行を見る
- 書き込みは、Workbook のマクロ用の操作と sortRows を使う。setColumnValues・appendRows・deleteRowsAt・addTableWithColumns
- エンジンの EditError は、MacroError にして出す
- 変えたものの数を MacroStats で数え、終わったあとに知らせる

### 値

src/macro/valueConversion.ts で変える。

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

src/macro/bluutTypes.ts が作る。

| ファイル | 内容 |
| --- | --- |
| bluut.d.ts | API の型。`declare module "bluut"` |
| book.d.ts | ブックから作る、表と列の型。`interface Tables` に書き足す。選択肢は各候補名のユニオン型、計算列は読み取り専用の `Computed<T>` |

- 1行目に API の番号 MACRO_API_VERSION を書く
- 説明文には現在の表示言語の `macroTypes` を使う
- lib は ES2022 だけにし、DOM・Node の型を出さない。fetch・fs などは型の誤りになる。console だけは宣言する

### コマンド

src/cli/bluut.ts。`npm run macro -- init|types|run|debug` で使う。VS Code の拡張は setup も使う。

- Vite で dist-cli/bluut.js にまとめてから動かす。設定は vite.cli.config.ts。エンジンは拡張子なしで import しているので、Node でそのままは動かせないため
- 相対パスはコマンドを実行したディレクトリ（`INIT_CWD`）を基準に解決する
- 表示言語は `BLUUT_LANG` で指定できる。指定がなければ `LC_ALL`、`LC_MESSAGES`、`LANG`、OS の言語の順に参照する

### run の流れ

1. 指定されたマクロが実行対象の `.ts` ファイルであることを確認し、ブックを開く。型定義ファイル（`.d.ts`）は実行できない
2. マクロのフォルダ内で検査対象の `.ts` ファイルに `@ts-ignore`・`@ts-nocheck`・`@ts-expect-error` が含まれていれば実行を中止する。フォルダ内の型定義が古ければ通知する
3. 一時フォルダに現在のブックの型定義と、マクロの型を検証する `check.ts` を作成し、`tsc` を実行する。設定は COMPILER_OPTIONS で、フォルダの tsconfig.json は使わない。strict に加えて noUncheckedIndexedAccess と、Node がそのまま動かせる書き方だけを許す erasableSyntaxOnly・verbatimModuleSyntax を使う。誤りは「ファイル:行:列」に直して並べる
4. Node.js 25 以上で `node --permission` を指定して子プロセスを起動する。読み取りは `dist-cli`、マクロのフォルダ、ブックに、書き込みは一時フォルダに制限する。通信や、子プロセス・ワーカーの作成は許可しない
   - 子プロセスには、言語・タイムゾーン・一時フォルダ・端末の色設定など、`src/cli/childEnv.ts` で許可した環境変数だけを渡す。`tsc` も同じ制限で実行する。型定義から `process.env` を除いても、実行時には参照できる。禁止する変数だけを列挙すると、未登録の変数に含まれるトークンなどをマクロがブックや端末に出力できてしまう
   - Windows では、Node が PATH・USERNAME などを自動で足すとされる。これらは見えるものと考える。Windows では確かめていない
   - 別の `.ts` ファイルを読み込めるように、マクロのフォルダ全体に読み取りを許可する。機密情報を含むファイルはこのフォルダに置かない
5. 子プロセスが `.ts` を読み込み、デフォルトエクスポートされた関数を呼び出す。非同期関数にも対応する。エラー時はスタックトレースから該当箇所の行番号と列番号を取得して表示する
6. 変更がある場合だけ、子プロセスが一時フォルダに `.bluut` を書き出す。親プロセスはそのファイルを元のブックと同じフォルダにコピーし、`rename` で元のブックを置き換える

### 1手ずつ動かす

`run … --slow <ミリ秒>` と `debug` は、ブックを変える操作を1回し終えるたびに、子がブックへ直接書き戻す。macroBook の onChange。1手と数えるのは setValues・addRows・deleteRows・sort・replaceRows・addTable の6つ。アプリは開いている .bluut の変更に気づいて読み直すので、画面が1手ずつ変わる。

- ブレークポイントで止まっているあいだは、Promise が進まない。書き出しは待たずに、writeBluutSync と writeZipSync で行う。1手ごとは、速さを優先して圧縮しない
- 「<ブック>.macro-step」に書いてから、rename で置き換える。アプリが書きかけを読まないようにするため。子に許す書き込みは、その2つのファイルと一時フォルダだけ
- --slow は Atomics.wait で待つ
- 最後まで動いたら、親が圧縮したブックで置き換える

実行前に親プロセスが `<名前>.before.bluut` を作る。既存のバックアップを上書きしないよう、同名のファイルがあれば実行を中止する。正常終了時は削除し、途中で書き戻した後に停止した場合はバックアップを残して復旧手順を示す。バックアップは .gitignore で管理対象から除外する。

### debug

子に `--allow-inspector --inspect-brk=127.0.0.1:9230` を足し、最初の行で止まってデバッガーを待つ。ポートは DEBUG_PORT。

- 権限制限下でデバッガーを接続するには `--allow-inspector` が必要になる
- **デバッグ中は同じ端末上の別のプログラムも接続でき、通信やファイルの制限が効かなくなるおそれがある。** ブレークポイントとステップ実行を使う `debug` に限ってポートを開き、実行前に警告する
- ポートが使用中の場合は、子プロセスを起動する前に実行を中止する
- Node は .ts の型を空白に置き換えて動かす。ソースマップなしで、ブレークポイントの行が合う
- 通信を制限した子プロセスには VS Code の自動接続が使えない。NODE_OPTIONS は渡さず、指定ポートへのアタッチ構成を使う

`init` は .vscode/launch.json も書く。作るのは bluutTypes.ts の launchJson で、あれば書き換えない。F5 で debug を動かす「Bluut：マクロをデバッグ」と、`--slow 800` の構成を入れる。コマンドのある `app/web/` とブックの場所は、init のときの実パスを書く。

## VS Code の拡張

マクロの .ts ファイルを開いて F5 を押し、一覧から対象ブックを選択する。実行コマンドを拡張に同梱しているため、リポジトリの取得やフォルダごとの初期設定は不要。

コードは src/vscode/。デバッガーの種類 `bluut` の DebugConfigurationProvider だけを持ち、デバッグアダプターは持たない。

### F5 の流れ

1. launch.json がなくても、開いているファイルが .ts なら、bluut の構成を補う。resolveDebugConfiguration
2. ブックを選ぶ。bookPicker.ts
3. `setup <フォルダ> <ブック>` で、型定義を書く。tsconfig.json・package.json は、なければ書く。VS Code の候補のもとになる
4. 「Bluut マクロ」のターミナルに、コマンドの出力を流す。F5 は `debug`、Ctrl+F5 は `run`。launch.json に slow があれば --slow を付ける
5. F5 なら、127.0.0.1:9230 が開くのを待ち、node の「つなぐ」構成を vscode.debug.startDebugging で始める。bluut の構成は、undefined を返して終える

- 2 からは resolveDebugConfigurationWithSubstitutedVariables で行う。ここで種類を node に変えて返すと、VS Code が node のデバッガーを用意しないまま始めようとして止まる
- 型エラーなどでポートが開く前にコマンドが終了した場合は、ターミナルに出力した理由を確認するよう案内する
- 初めてのフォルダに launch.json がなければ、Bluut の構成だけのものを書く。次からは、デバッガーの選択が出ない

### ブックの一覧

ブック一覧は、現在のマクロで使ったブック、他のマクロで使ったブック、同じフォルダの .bluut、「ほかのファイルを選ぶ…」の順に表示する。利用履歴は globalState に最大10件保存する。実パスで重複を除き、存在しないファイルは表示しない。

アプリで開いている .bluut は、ブラウザがファイルの場所をページに渡さないので、一覧に出せない。同じファイルを選べば、アプリが読み直す。

### Node

マクロの通信を制限するため、VS Code とは別にインストールした Node.js 25 以上で実行する。実行ファイルは `bluut.nodePath` で指定する。未設定の場合は `PATH` から `node` を探す。見つからない場合やバージョンが古い場合は理由を表示する。

`bluut.nodePath` は、ユーザー設定とリモートの設定でだけ効く。宣言の scope を machine にしている。ここに書いたプログラムは、マクロと違って権限を絞らずに動く。ワークスペースの設定で決められると、もらったフォルダを開いて F5 を押しただけで、フォルダの作り手が選んだプログラムが動いてしまうため。

`src/vscode/nodePath.ts` で実行ファイルの絶対パスを特定してから起動する。Windows で実行ファイル名だけを指定すると、`PATH` より先に作業フォルダが検索され、マクロと同じフォルダにある `node.exe` が起動するおそれがある。このため、`PATH` や設定に含まれる相対パスは使わない。Windows での動作は未確認。

### 止め方

src/vscode/commands.ts の Session が実行中のコマンドを1つに制限する。再実行時は直前のコマンドが終了するまで待つ。

- SIGINT・SIGTERM・SIGHUP を受けたら子プロセスも終了させ、後処理を行う。子プロセスが残ってデバッグ用ポートが開いたままになるのを防ぐ
- Windows では、システムフォルダの `taskkill.exe` を絶対パスで起動し、`/T /F` で子プロセスも含めて強制終了する。後処理を実行できないため、一時フォルダとバックアップが残る。Windows での動作は未確認
- 停止時に後処理を実行できる場合は、ブックに一度も書き戻していなければバックアップを削除し、書き戻していれば残す
- バックアップが残っているブックでマクロを再実行するときは、「元に戻してから動かす」と「今の状態から動かす」のどちらかを選ぶ。前者はバックアップ作成後の変更を破棄し、後者はバックアップを削除する。処理は `extension.ts` の `settleBackup` と `src/cli/backup.ts` が担う
- 利用者が実行を停止した場合は、エラーを通知しない
- 停止対象はターミナル単位で管理する。ターミナルを閉じた通知が遅れて届いても、次のコマンドを誤って終了させないため

### 型の確かめ

VS Code に入っている TypeScript を使い、コマンドに BLUUT_TSC で渡す。場所は `vscode.env.appRoot` の extensions/node_modules/typescript/lib/typescript.js。拡張には入れない。入れると、.vsix が OS ごとに分かれ、大きくなるため。

- VS Code にはライブラリだけがあり、tsc.js は入っていない。コマンドは `node -e` で executeCommandLine を呼ぶ。引数と出力は tsc と同じ
- TypeScript 6 は、空の `--types` を受け付けない。空の一覧の設定は渡さない

### 言葉

VS Code の言語から選び、コマンドにも BLUUT_LANG で渡す。文言は i18n の `vscode` の節。拡張の一覧・設定に出る package.nls*.json は、ビルドのときに src/vscode/manifest.ts が i18n の表から作る。既定は英語。

### ビルドと配り方

`npm run vscode:package` が、app/web/release/bluut-macro-<バージョン>.vsix を作る。scripts/vscodePackage.ts。

- 拡張は、vite.vscode.config.ts で CommonJS の extension.cjs にする。コマンドの bluut.js と、宣言・nls・README・LICENSE・NOTICE・アイコンをまとめる
- .vsix は ZIP なので、エンジンの writeZipSync で作る。src/vscode/vsix.ts。node_modules は入れない
- @vscode/vsce は署名用の @vscode/vsce-sign に依存する。この依存関係がライセンス方針に合わないため採用しない
- インストールには `code --install-extension <.vsix>` または VS Code の「VSIX からのインストール…」を使う。配布先は Releases。マーケットプレイスへの掲載はマクロ API が安定してから検討する

### マクロと拡張のテスト

| テスト | 確かめること |
| --- | --- |
| src/macro/api.test.ts・bluutTypes.test.ts | 読み書き・型の止め方・行・テーブル・型定義 |
| tests/unit/macro/macro-cli.test.ts | まとめたコマンドを通しで動かす。書き戻し・誤り・通信と書き込みが止まること・setup・BLUUT_TSC・途中で止めたときの片付け・サンプルのマクロの結果 |
| tests/unit/samples/macroSample.test.ts | site/samples/macros/ のブックと型定義 |
| src/cli/backup.test.ts | 写しで戻す・写しを消す |
| src/vscode の bookPicker・commands・manifest・vsix のテスト | 一覧の順・止め方・全対応言語の宣言がそろうこと・.vsix の中身 |
| bench/macro.bench.ts | 100万行×20列の、列の読み書きの速さ |

VS Code 上で拡張を起動する自動テストはない。[F5 の流れ](#f5-の流れ)は手動で確認する。
