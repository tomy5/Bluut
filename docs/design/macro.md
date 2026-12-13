# マクロ

[設計書の目次へ](../DESIGN.md)

## マクロ：VS Code で書き、ターミナルから動かす

作成：2026-12-12

TypeScript で書いた処理を VS Code 拡張またはターミナルから実行し、手元の .frogel を更新する。[サンプルで試す手順](../../samples/macros/README.md)を参照。アプリから動かす版は[アプリからマクロを動かす](future.md#アプリからマクロを動かす)に書く。

### 決めたこと

開発者の決定。

- **専用のエディタは作らない**：候補・型の誤りの赤線・検索・Git など、プログラムを書く道具は VS Code にそろっている。アプリの中に同じものを作るより使いやすい
- **先にターミナルから動かす版を作る**：アプリの中で動かす仕組みより作るものが少なく、API と型定義を先に固められる。アプリから動かす版も、同じ API と型定義を使う
- **書けるのは TypeScript だけ**：JavaScript には型がなく、数字と文字の取り違えを、実行するまで見つけられない。型を確かめてからでないと動かさないので、ない列や、数値の列への文字の書き込みは、動かす前に見つかる
- **通信のできない環境で動かす**：もらったマクロを動かしても、データが外へ送られたり、ほかのファイルが書き換えられたりしないようにする。通信を止められるのは Node 25 からなので、それより古い Node では動かさない
- **書き換えられるのは .frogel だけ**：CSV・Excel に書き戻すと、型などが消える
- **「元に戻す」では戻せない**：実行前にファイルをコピーしておく。マクロはファイルを直接更新するため、アプリで読み直すと、それまでの[操作の取り消し記録](files.md#元に戻す)は消える。ファイルに保存済みの[履歴の時点](files.md#履歴の時点)は、[マクロが1手ずつ書き戻すとき](../../app/src/cli/frogel.ts)も引き継ぐ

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
| 空値 | null |

書くときは型を確かめ、合わなければ、列・行・直し方を添えた MacroError で止める。日付・日時は、ISO の形だけを受け付ける。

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
2. ブックを開く。フォルダの型定義が古ければ知らせる
3. 一時フォルダに、今のブックの型定義と、マクロの形を確かめる check.ts を書き、tsc を流す。設定は COMPILER_OPTIONS で、フォルダの tsconfig.json は使わない。strict に加えて noUncheckedIndexedAccess と、Node がそのまま動かせる書き方だけを許す erasableSyntaxOnly・verbatimModuleSyntax を使う。誤りは「ファイル:行:列」に直して並べる
4. 子のプロセスを `node --permission` で起こす。読めるのは dist-cli・マクロのフォルダ・ブック、書けるのは一時フォルダだけ。通信・子のプロセス・ワーカーは使えない。Node 25 以上が要る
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

1手ずつのときは、「失敗したら変えない」が成り立たない。始める前に、親が「<名前>.before.frogel」に写しを残す。最後まで動いたら消し、途中で止まったら残して戻し方を出す。すでに写しがあれば止める。写しは .gitignore で git に入れない。

### debug

子に `--allow-inspector --inspect-brk=127.0.0.1:9230` を足し、最初の行で止まってデバッガーを待つ。ポートは DEBUG_PORT。

- 権限を絞った Node は、--allow-inspector がないと、デバッガーの口を黙って開かない
- 口が開いているあいだは、手元のほかのプログラムもつなげるので、守りが弱くなる。通信やファイルの制限が、効かなくなるおそれがある。debug のときだけ開き、始めるときに知らせる。ブレークポイントで止めて1行ずつ確かめられることは、マクロを書くうえで欠かせないので、開発者が受け入れた
- ポートが使われていれば、子を起こす前に止める
- Node は .ts の型を空白に置き換えて動かす。ソースマップなしで、ブレークポイントの行が合う
- VS Code が自動でつなぐ仕組みは、通信のできない子ではつながらない。NODE_OPTIONS は子に渡さず、決めたポートに「つなぐ」構成でつなぐ

`init` は .vscode/launch.json も書く。作るのは frogelTypes.ts の launchJson で、あれば書き換えない。F5 で debug を動かす「Frogel：マクロをデバッグ」と、`--slow 800` の構成を入れる。コマンドのある app/ とブックの場所は、init のときの本当の場所を書く。

## VS Code の拡張

作成：2026-12-12

.ts を書いて F5 を押すだけで、一覧から選んだブックに対してマクロを動かせるようにする。フォルダごとの準備も、コマンドを打つ手間も要らない。拡張にコマンドを入れてあるので、このリポジトリを持たない人にも配れる。開発者の決定。

コードは src/vscode/。デバッガーの種類 `frogel` の DebugConfigurationProvider だけを持ち、デバッグアダプターは持たない。

### F5 の流れ

1. launch.json がなくても、開いているファイルが .ts なら、frogel の構成を補う。resolveDebugConfiguration
2. ブックを選ぶ。bookPicker.ts
3. `setup <フォルダ> <ブック>` で、型定義を書く。tsconfig.json・package.json は、なければ書く。VS Code の候補のもとになる
4. 「Frogel マクロ」のターミナルに、コマンドの出力を流す。F5 は `debug`、Ctrl+F5 は `run`。launch.json に slow があれば --slow を付ける
5. F5 なら、127.0.0.1:9230 が開くのを待ち、node の「つなぐ」構成を vscode.debug.startDebugging で始める。frogel の構成は、undefined を返して終える

- 2 からは resolveDebugConfigurationWithSubstitutedVariables で行う。ここで種類を node に変えて返すと、VS Code が node のデバッガーを用意しないまま始めようとして止まる
- 口が開く前にコマンドが終わったら、ターミナルを見るよう知らせる。型の誤りなど
- 初めてのフォルダに launch.json がなければ、Frogel の構成だけのものを書く。次からは、デバッガーの選択が出ない

### ブックの一覧

上から、このマクロで前に使ったもの、ほかに前に使ったもの、マクロと同じフォルダの .frogel、「ほかのファイルを選ぶ…」の順。前に使ったものは globalState に10件まで覚える。同じファイルは本当の場所で見分けて1回だけ出し、もうないファイルは出さない。

アプリで開いている .frogel は、ブラウザがファイルの場所をページに渡さないので、一覧に出せない。同じファイルを選べば、アプリが読み直す。

### Node

マクロは、VS Code の中の Node ではなく、外の Node で動かす。通信を止める権限の仕組みを使うため。25 以上が要る。設定 `frogel.nodePath` で決め、空なら PATH の node を使う。見つからない・古いときは、理由を出す。

`frogel.nodePath` は、ユーザー設定とリモートの設定でだけ効く。宣言の scope を machine にしている。ここに書いたプログラムは、マクロと違って権限を絞らずに動く。ワークスペースの設定で決められると、もらったフォルダを開いて F5 を押しただけで、フォルダの作り手が選んだプログラムが動いてしまうため。

Node は、src/vscode/nodePath.ts で PATH を探し、絶対パスで起こす。名前だけで起こすと、Windows では PATH より先に今のフォルダが探され、マクロと同じフォルダの node.exe が動き得るため。PATH の中の相対パスと、設定に書いた相対パスは使わない。Windows では確かめていない。

### 止め方

動かすコマンドは、いつも1つ。動かし直すときは、前のものが終わるのを待ってから始める。src/vscode/commands.ts の Session。

- コマンドは SIGINT・SIGTERM・SIGHUP を受けると、子のプロセスも止め、片付けてから終わる。子だけが残ると、デバッガーの口が開いたままになり得るため
- Windows には合図がないので、taskkill /T で子ごと止める。Node と同じ理由で、システムフォルダの taskkill.exe を絶対パスで起こす。片付けができず、一時フォルダと写しが残る。Windows では確かめていない
- 1手も書き戻さないうちに止めたら、写しは消す。書き戻したあとなら残す
- 写しが残ったブックを動かすときは、「元に戻してから動かす」「今の状態から動かす」を聞く。extension.ts の settleBackup と、src/cli/backup.ts
- 使う人が止めたときは、失敗の知らせを出さない
- 止める相手は、ターミナルごとに分ける。VS Code が、閉じたことを知らせてくるのは遅れることがある。「いま動いているもの」を止める作りでは、次のコマンドを止めてしまうと考えられるため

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
- 公式の道具の @vscode/vsce は使わない。オープンソースでない署名の部品 @vscode/vsce-sign を連れてきて、依存のライセンスの決まりに合わないため。開発者の決定
- 入れ方は `code --install-extension <.vsix>`。使う人は、Releases からダウンロードして「VSIX からのインストール…」で入れる。マーケットプレイスには出していない。作ったばかりで、マクロから使える機能も変わることがあるので、形が落ち着いてから決める

### マクロと拡張のテスト

| テスト | 確かめること |
| --- | --- |
| src/macro/api.test.ts・frogelTypes.test.ts | 読み書き・型の止め方・行・テーブル・型定義 |
| tests/unit/macro/macro-cli.test.ts | まとめたコマンドを通しで動かす。書き戻し・誤り・通信と書き込みが止まること・setup・FROGEL_TSC・途中で止めたときの片付け・サンプルのマクロの結果 |
| tests/unit/samples/macroSample.test.ts | samples/macros/ のブックと型定義 |
| src/cli/backup.test.ts | 写しで戻す・写しを消す |
| src/vscode の bookPicker・commands・manifest・vsix のテスト | 一覧の順・止め方・宣言が4言語あること・.vsix の中身 |
| bench/macro.bench.ts | 100万行×20列の、列の読み書きの速さ |

拡張を VS Code の中で通しで動かすテストの道具は、入れていない。F5 の流れは、開発者が手で確かめる。
