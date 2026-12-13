# アーキテクチャと技術スタック

[設計書の目次へ](../DESIGN.md)

## 画面側と Worker の分担

- 画面側のメインスレッドは、描画と入力だけを担当する
- データ本体・数式・ソートは、すべて Web Worker に置く
- サーバーは持たず、ブラウザだけで完結させる

```mermaid
flowchart LR
  subgraph Main["画面側（メインスレッド）"]
    UI["UIの外枠（React）<br/>リボン・列の設定・一覧"]
    Grid["Canvasグリッド<br/>見えている範囲だけを描画"]
    Input["セル編集用の入力欄<br/>編集中のセルだけに重ねる（IME対応）"]
  end
  subgraph Worker["Web Worker（計算エンジン）"]
    Store["列ストア<br/>型付き配列で列ごとに保持"]
    Formula["数式エンジン<br/>構文解析→型チェック→列関数へ変換"]
    Graph["再計算<br/>使われる計算列から順に計算"]
    Query["クエリ<br/>ソート・フィルタ・検索（表示順の配列）"]
  end
  Files["ファイル<br/>.frogel・Excel・CSV・TSV"]
  Main -- "編集・スクロール（postMessage）" --> Worker
  Worker -- "表示行の値" --> Main
  Files <-- "開く・保存" --> Worker
```

画面側は、スクロールや編集の操作を Worker に送る。Worker は「今見えている行の値」だけを返す。100万行分のデータが画面側に渡ることはない。

## 採用した技術

| 役割 | 採用するもの | 理由 |
| --- | --- | --- |
| 言語 | TypeScript の strict | Worker 側と画面側で型定義を共有できる |
| ビルド | Vite | 起動が速く、Worker の読み込みも標準で扱える |
| UI の外枠 | React | リボンや設定画面だけに使う。グリッドには使わない |
| グリッド描画 | 自作。Canvas 2D | DOM を使わず、100万行でも描く量を一定に保てる |
| Worker 呼び出し | 自作。postMessage と型付きのメッセージ | 依存を増やさず、型付き配列の受け渡し方を自分で決められる |
| CSV 解析 | 自作 | 行の配列を作らずに、列へ直接書き込める。Papa Parse は行ごとの配列を作る |
| 保存 | 手元のファイル。File System Access API を使う | ブラウザの中のデータは消えることがあり、ほかのパソコンへも持ち出せない。API が使えないブラウザでは、.frogel をダウンロードする |
| テスト | Vitest と Playwright | 計算部分は単体テスト、画面は E2E テストで確かめる |

### ライブラリを増やさない

ライブラリは、できるだけ使わない。依存を増やさず、速さに関わる作りを自分で決められるようにするため。上の表の自作のほかに、ZIP・Excel 形式の読み書き・Service Worker も自作している。

足すときの決まりは、CLAUDE.md にある。

### GitHub Actions

ブランチに push すると、.github/workflows/ci.yml が、型チェック・単体テスト・E2E を Linux の Chromium で流す。スマホ・タブレットの Claude Code から作業しても、同じ条件で確かめられるようにするため。公開のリポジトリなので無料で使える。

性能の測定と説明の写真は、マシンとフォントで結果が変わるので、Mac で行う。

## CSV の文字コードと区切り文字の判別

src/engine/io/csvLoader.ts で行う。UTF-8 と Shift_JIS を自動で判別する。

### 読む単位

readBlocks で、先頭から 64KB ずつに区切り直してから読む。ブラウザがファイルをどこで分けて渡してくるかで、判定が変わらないようにするため。ためるのは 64KB だけ。

### 文字コード

1. BOM があれば、それに従う。読み直しはしない
2. BOM がなければ、先頭 64KB が UTF-8 として正しいかで決める
3. UTF-8 と決めたのに、その先で読めなくなったら、最初の ASCII でないバイトから4バイトを見る
   - UTF-8 として正しくなければ、Shift_JIS とみなす。sink を作り直し、先頭から読み直す。この処理は readCsvWithRetry にある
   - 正しければ、壊れた UTF-8 とみなす。読み直さずに、読めないと知らせる

最後の文字が途中で切れたファイルも、読めないと知らせる。CSV の書き方の誤りでは、読み直さない。

### 区切り文字

拡張子で決まらなければ、先頭 64KB の中の1行目で決める。

### 割り切り

先頭 64KB の中で UTF-8 が壊れていれば、Shift_JIS として読める限り Shift_JIS で開く。そのため、文字化けすることがある。Shift_JIS にも UTF-8 として正しく見える並びがあり、完全には見分けられない。

## フォルダの構成

一番上には人が見るものを置き、コード・テスト・設定はすべて app/ に入れる。フォルダの一覧を開いたときに、人が見るものがすぐ見つかるようにするため。何を一番上に置くかの決まりは、CLAUDE.md にある。

### 一番上

| 場所 | 中身 |
| --- | --- |
| README.md | フォルダの案内とアプリの URL、ライセンス |
| CLAUDE.md | 開発ガイドライン。Claude Code への指示 |
| AGENTS.md | ほかの AI の道具に、CLAUDE.md を読むよう案内する |
| LICENSE | Apache License 2.0 の全文 |
| NOTICE | 著作権の表示。Frogel、Copyright 2026 tomy5 |
| Frogel.code-workspace | VSCode でこのフォルダを開くためのファイル |
| docs/ | 人向けの説明の HTML。ブラウザで index.html を開く。images/ に画面の写真。設計書は DESIGN.md と design/、次の開発に使う文書は kit/ |
| samples/ | 手で動きを確かめるためのデータ |
| out/ | `npm run stats` などが書く出力。git に入れない |
| app/ | 開発用 |

### samples/

| 場所 | 中身 |
| --- | --- |
| csv/ | CSV のサンプル |
| frogel/ | 計算列のブック |
| macros/ | マクロの例と例のブック |
| large/ | 計測用の大きな CSV。git には入れない |

- UTF-8 の CSV は、Excel で開いても化けないよう BOM を付ける。例外は、Shift_JIS の 05・BOM なしを試す 06・空のファイルの 11。tests/unit/samples.test.ts が確かめる
- frogel/ と macros/ のブックは、`npm run samples` で作る。もとは scripts/formulaSample.ts と scripts/macroSample.ts

### app/

```text
docs/           設計書。DESIGN.md が入口で、本文は design/ に章ごとに置く
src/
  app/          UI の外枠。React で、リボン・列の設定・左の一覧など
    actions/    表の操作
    files/      ファイルの出し入れと、保存・読み込みの手順
  grid/         Canvas グリッド、セル編集用の入力欄、選択範囲
  engine/       Web Worker で動く部分。DOM を参照しない
    store/      列ストア、型ごとの配列、空値の管理
    types/      型ごとの値の読み方と見せ方、型の推定と変換
    formula/    字句解析、構文解析、型チェック、列関数への変換、組み込み関数、再計算
    query/      ソート、フィルタ、集計、重複
    search/     検索と置換。正規表現は検索用の Worker で動かす
    io/         CSV・TSV の読み込みと書き出し
    file/       .frogel と Excel 形式の読み書き、ZIP
  macro/        マクロの API と型定義。Workbook の上に Book・Table・Column を作る。DOM を参照しない
  cli/          マクロのコマンド。Node で動く
  vscode/       Frogel の VS Code 拡張。F5 でマクロを動かす
  shared/       画面側と Worker で共有する型定義と文言
  pwa/          Service Worker
tests/
  unit/         構成のテスト。engine などの単体テストは、コードと同じフォルダに置く
  e2e/          画面のテスト
  fixtures/     テストで使うデータ
  perf/         ブラウザでの読み込みとスクロールの計測
  docs/         人向けの説明に載せる画面の写真を撮る
  video/        紹介ページの動画を撮る
bench/          エンジンだけの性能計測
scripts/        サンプル・アイコン・動画・配るファイルなどを作るスクリプト
public/         アイコン、フォント、PWA の設定
```

### コマンドと作るもの

| コマンド | すること | 設定・スクリプト |
| --- | --- | --- |
| `npm run bench` | Node での計測 | bench/ |
| `npm run bench:browser` | ブラウザでの計測 | playwright.perf.config.ts |
| `npm run docs:screenshots` | ハンドブックの写真を撮る | playwright.docs.config.ts |
| `npm run docs:video` | 紹介動画を撮る | playwright.video.config.ts・scripts/video.ts |
| `npm run macro` | マクロのコマンドを dist-cli/frogel.js にまとめて動かす | vite.cli.config.ts |
| `npm run vscode:package` | VS Code 拡張の .vsix を作る | vite.vscode.config.ts・scripts/vscodePackage.ts |

## 画面の外枠の分け方

src/app/App.tsx は、1つの関数に機能が集まって 3,700行になっていたので、役割ごとに分けた。App.tsx は約1,350行になった。

### 小さな部品

| ファイル | 役割 |
| --- | --- |
| Ribbon.tsx | リボンの枠とボタンのまとまり。枠はタブ・隠す・重ねて出すを受け持つ。クイックアクセスに入れられる操作の id もここ |
| NameEditors.tsx | 列の見出しとテーブルの一覧の、名前の入力欄 |
| ZoomControl.tsx | 右下の表示倍率 |
| clipboard.ts | クリップボードへの書き込み |
| commandRules.ts | 入れ替えた表示・読み取り専用のテーブルで止める操作と、検索の欄の中でも使える操作 |
| appText.ts | App.tsx で使う短い文言の組み立て |

### 表の操作

src/app/actions/ に、機能ごとに置く。

| ファイル | 役割 |
| --- | --- |
| context.ts | 操作が共通で使う材料。エンジン・表・開いているテーブル・選択範囲・結果の反映・知らせ |
| selectionInfo.ts | 選択範囲から決まる値 |
| rowsColumns.tsx | 行・列を足す・消す・移す。セルに入れる。入れるのは、今日の日付・続き・デコード・貼り付け |
| sortDuplicates.ts | 並べ替えと重複の削除 |
| filter.ts | 絞り込み |
| summary.ts | 集計行 |
| constants.ts | 定数 |
| columns.ts | 列の設定と列名の変更 |
| fitColumns.ts | 列の幅を中身に合わせる |
| tables.tsx | テーブルの作成・移動・名前・コピー・貼り付け・読み取り専用・削除 |

- actions/ の関数は、材料を受け取って操作の組を返すだけ。状態も effect も持たず、App が持つ
- App が描き直すたびに作り直す。中の activeTable・selection は、いつもその描画の時点の値になる
- hook にして覚えさせることはしない。古い値を見る不具合が入りやすいため
- 表の GridView からの知らせは、sortClicked などの App の ref を通して呼ぶ

### 操作の一覧とメニュー

どれも、App が描き直すたびに作り直す。

| ファイル | 役割 |
| --- | --- |
| commandList.ts の createCommands | すべての操作の名前・キー・使えない理由・すること。「操作を探す」・ショートカットキー・リボンのもと |
| ribbonItems.ts の createRibbonItems | リボンのボタンの定義。アイコン・短い名前・押された見た目 |
| menus.ts | 表・クイックアクセスツールバー・テーブルの一覧の、右クリックのメニュー |

操作を足すときは、commandList.ts に書く。リボンのボタンを足すときは、次の3か所に書く。

1. ribbonItems.ts に定義を書く
2. Ribbon.tsx の RIBBON_ITEM_IDS に id を書く
3. RibbonContent.tsx に並べる

### 画面のまとまり

| ファイル | 役割 |
| --- | --- |
| TopBar.tsx | 上の帯 |
| RibbonContent.tsx | リボンのタブごとのボタンの並び |
| Sidebar.tsx | 左のテーブルと定数の一覧 |
| StatusBar.tsx | 下の欄 |

### App.tsx に残すもの

全体の状態・起動とブックの切り替え・キー操作・GridView とのやり取り・部品のつなぎを残す。

- 表の位置を戻す処理などは、effect の動く順番に頼っているので移さない
- 右のパネル・窓・メニューは、別のファイルの部品を呼ぶだけなので、App.tsx に並べたままにする。分けても受け渡しが増えるだけのため

## 表の分け方

src/grid/GridView.ts は 3,100行あったので、「描く」と「位置を計算する」を外へ出した。GridView.ts は約1,500行になった。分け方は、開発者の決定。

選択・マウスとキーの操作・入力・スクロールは、GridView に残す。操作は選択・ドラッグ・入力欄を同時に書き換えるので、分けると受け渡しが増えるだけのため。テーブルの差し替えと、App やテストから呼ぶ窓口も残す。

### どこを直すか

- 表の描き方を変えるときは、paint で始まるファイル
- 位置の計算を変えるときは、GridLayout.ts

### 型と寸法

gridTypes.ts に、型・寸法の定数・表示倍率の範囲を置く。React の側も、GridView のクラスが要らなければここから読み込む。主な型は次の3つ。

- GridActions：App に頼む操作
- Hit：押した場所
- Drag：ドラッグ

### 位置の計算

GridLayout.ts が、次のものを計算する。

- 列の幅と位置、スクロールできる範囲
- セルの四角、つまみの位置
- 画面のどこに何があるか。hitTest で調べる

Canvas にも DOM にも触らない。文字の幅は GridView が測って渡す。そのため、列の固定・表示倍率・入れ替えの組み合わせを、GridLayout.test.ts の単体テストで確かめられる。描いたセルの場所を押したら、どの組み合わせでもそのセルになることを見る。

位置を決める値は、GridLayout だけが持つ。いまのテーブル・列の幅・表の広さ・スクロールの位置・表示倍率・入れ替えがこれに当たる。

- GridView は `Readonly<GridLayout>` として持つ。値を書き換えようとすると、型チェックで止まる
- 変えるときは、scrollTo・setTable・setColumnWidth などを呼ぶ
- 同じ値を2か所に持つと、片方だけ古くなる不具合が入りやすいため、この形にした

### 固定する列の数

設定の TableInfo.frozenColumns のうち、表に入りきる分だけを固定する。計算は GridLayout の fitFrozen。開発者の決定。

固定した列だけで表が埋まると、次の不都合が起きたため。

- ほかの列がどこにも見えず、スクロールしても出てこない
- 入力欄も画面の外に出て、打った文字が見えない

決め方は次のとおり。

- 固定していない列のために、列1つ分の 120px を残す。定数は GHOST_WIDTH
- 決め直すのは、表の広さ・表示倍率・行番号の欄の幅・テーブルの情報が変わったとき
- 列の幅をドラッグしているあいだは変えない
- 設定と .frogel の中身は変えない。表が広くなれば、元の数に戻る

入りきらない列があることは、次のように伝える。

- 入りきらない列の数の unfitFrozen が変わったら、GridActions の unfitFrozenChanged で画面側に知らせる。列の設定に「いま固定しているのは3列」のように出す
- 固定したときは、固定した列の数を知らせに出す。入りきらなければ、実際に固定できる数も出す。列の設定を開いていなくても分かるようにするため。数は GridLayout の fittingFrozen で求める

固定の入口は2つあり、どちらも左端から今の列までを固定する。入口も、開発者の決定。

- 列の設定
- リボンの「表示」→「列」→「列を固定」。「操作を探す」からも使える。今の列までを固定しているときは押された見た目になり、もう一度押すと解除する

### 表の絵

描く関数は、描く先の ctx と状態を受け取って描くだけで、状態は変えない。

| ファイル | 役割 |
| --- | --- |
| paintState.ts | 描くのに使う状態の PaintState と、そこから決まること |
| paintGrid.ts | 絵の入口の paintGrid。本体・スクロールバー・列を移すときの影。本体は、縞・値・罫線・選んだ範囲・行番号 |
| paintHeaders.ts | 見出しと集計行 |
| paintTransposed.ts | 行と列を入れ替えた表示 |
| paintParts.ts | 部品の絵。セルの値・チェック・選択肢の札・% のバー・計算できない印・見出しのボタン・型のアイコン |

PaintState が持つのは、次のもの。状態を変えるのは GridView だけで、描く関数は `Readonly<PaintState>` で受け取る。

- 選択・マウスの位置・検索の結果・選択肢の色・グループ化の順・ドラッグ
- GridLayout と RowCache への参照

そこから決まることは、どのボタンを見せるか・グループ化で隠す値・集計行に出すもの・右下のつまみの場所。

## セルの入力欄の分け方

src/grid/CellEditor.ts は 696行あったので、入力欄の下に出すものを3つの部品に分けた。CellEditor.ts は約440行になった。分け方は、開発者の決定。

| ファイル | 役割 |
| --- | --- |
| FormulaAssist.ts | 「=」から数式を打っているときの手助け。一言・引数の説明・候補・色分け・表の列を押して列名を入れる操作 |
| ChoiceList.ts | 選択肢の列で出す一覧 |
| TextCounter.ts | 長いテキストの文字数 |

- 部品は、自分の要素と状態だけを持つ。入力中か、確定を待っているかといった CellEditor の状態は見ない
- FormulaAssist は、入力欄の文字を書き換えるが、確定はしない。書き換えたら CellEditor に知らせ、打ったときと同じに扱ってもらう

### CellEditor.ts に残すもの

互いの順番に頼っていて、分けると不具合が入りやすいものを残す。

- 確定と、そのあいだに打った分の続き。commit・queue・replay
- 日本語入力
- どのキーを先に使うか
- 入力欄と、下に出すものの位置合わせ

### 確かめ方

DOM が要るので単体テストはなく、E2E で確かめる。主なものは、edit・formula-in-cell・formula-assist・formula-pick・formula-highlight・text-limit。

## コードの量の推移

作成：2026-12-10

`npm run stats` が、git の履歴から、ファイル数と行数を数える。app/scripts/stats.ts。定期的に記録する仕組みは作らず、見たいときに数え直す。

| ファイル | 区切り |
| --- | --- |
| out/stats.csv | 1日。その日の最後のコミットの時点 |
| out/stats-today.csv | 今日の1時間。0時から今の時間まで、それぞれの時間の終わりの時点。打つたびに上書きする |

列は、日時・コミット・種類・ファイル数・行数の5つ。1つの種類を1行にして、縦に並べる。種類ごとに列を分けると、横に長くて読めないため。開発者の決定。

- stats.csv の日時は、数えたコミットの実際の時刻
- stats-today.csv の日時は「2026-12-13 09:00」のような1時間の区切りで、その時間の終わりの時点を数える。0時から今の時間まで、どの時間も行を作るので、24時間分を比べやすい。開発者の決定
  - コミットのない時間は、前の状態を引き継ぐ。今日の最初のコミットより前は、昨日の最後の状態
  - まだ来ていない時間の行は作らない。来ていない時間に数を入れると、まだない数に見えるため。開発者の決定
- 種類は、engine などの分類と、「言語：TypeScript」のような言語。ファイルが1つもない種類の行は作らない
- 分類と言語は、同じファイルを別の分け方で数えたもの。両方を足すと2倍になるので、合計するときは種類で絞り込む
- 1日の中の動きも見たいが、コミットごとでは行が多すぎるので、2つに分けた。開発者の決定
- どちらも BOM 付きで、git に入れない。日と時間は PC の時刻で区切る。stats.csv では、コミットのない日の行は作らない
- git ls-tree と git cat-file --batch で読むので、作業中のファイルには触れない

### 数え方

- 分類は、app/src の下の engine・grid・app・shared・cli・vscode・macro と、単体テスト・E2E・docs。どれにも入らないファイルは数えない。開発者の決定
- 単体テストは、*.test.ts(x) と app/tests/unit。E2E は app/tests/e2e、docs は docs/。前の置き場の app/docs/ も含める
- 言語は拡張子で見分ける。TypeScript・JavaScript・CSS・HTML・Markdown・その他。数えるのは分類に入るファイルだけなので、分類の合計と言語の合計は同じになる
- 空行と、空白だけの行は数えない。写真などの文字でないファイルは、ファイル数にも入れない。先頭 8000 バイトに 0 のバイトがあるかで見分ける。SVG も、絵なので数えない

確かめるのは tests/unit/stats.test.ts。

## 外からの点検で、直さないと決めたもの

ほかの AI にコードを読んでもらった点検で、不具合ではないかと言われたが、意図した作りとして残したもの。同じ指摘をまた受けたときに、ここを見て判断する。

| 指摘 | 残した理由 |
| --- | --- |
| 前の形の .frogel（バージョン 1）と、前の名前のときの専用ファイルを開けない | 開発版のあいだは、前の形のための変換を作らない。前のバージョンで Excel 形式か CSV に書き出してから開く |
| Service Worker の取り置きが、1ファイルでも取れないと入らない | 一部だけで入れると、オフラインで開いたときに壊れた画面になる。入れなければ古いバージョンのまま動くので、安全 |
| Safari・Firefox の保存で、ダウンロードを取りやめても「保存済み」になる | ページからは、ダウンロードできたかが分からない。保存済みにしないと、できたあとも閉じるたびに聞き続ける。代わりに、ダウンロードの一覧を確かめるよう知らせる |
| 上書き保存で、書く途中で失敗すると元のファイルが壊れる | createWritable は一時ファイルに書き、close() で入れ替えるので、元のファイルは残る。失敗したときに abort() で捨てる処理だけを足した |
| 再計算のたびの依存の調べ直しが、計算列の数の3乗になる | 計算の量としては本当。計算列が数十までなら気にならない。20列でおよそ8,000回の軽い処理。[ディスカッション #77](https://github.com/tomy5/frogel/discussions/77) に置き、100列を超えるブックが出てきたら直す |
| 描くたびに入力欄の位置を測る・選択肢の札の文字の幅を毎回測る | 100万行のスクロールは 60fps を保っている。[ディスカッション #79](https://github.com/tomy5/frogel/discussions/79) に置き、測って遅くなったら直す |
| 表の中身がスクリーンリーダーに伝わらない | 本当。大きな仕事なので [ディスカッション #76](https://github.com/tomy5/frogel/discussions/76) に置き、別の依頼で計画から始める |
