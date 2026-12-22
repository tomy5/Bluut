// 日本語版の字幕と VOICEVOX の共通原稿。字幕だけを別に書かない。
// tools/media/video/build.ts が読みを確認して音声を作り、録画時には各音声の長さに合わせて字幕を切り替える。

/** 声：VOICEVOX の春日部つむぎ（ノーマル）。動画の最後と紹介ページに「VOICEVOX:春日部つむぎ」と書く（利用規約の条件） */
export const SPEAKER = 8;
export const CREDIT = "VOICEVOX:春日部つむぎ";
/** 読む速さと抑揚（1 が VOICEVOX のふつう） */
export const SPEED = 1.045;
export const INTONATION = 1.05;

export const NARRATION = {
  title: "Bluut で、問い合わせの対応費用を計算します。",
  autoFit: "CSVを開くと、見出しや値に合わせて列の幅が自動で整います。",
  autoFitBenefit: "余分な余白が減り、値も見切れにくくなります。",
  types: "次に、入力ミスを防ぎます。",
  typeIcons: "見出しのアイコンを押すと、列の型を確認できます。",
  typeNumber: "数値の列に「30分」と入力してみます。",
  typeStop: "単位があると登録できません。数字だけを入力してください。",
  formula: "費用の列を追加します。",
  formulaHow: "見出しをダブルクリックして列名を付け、型のメニューで数式を選びます。時間を60で割り、時給の3000円を掛けます。",
  formulaDone: "15分なら750円。すべての行に同じ式が適用されます。",
  constant: "時給を定数にします。",
  constantHow: "左の「定数」に、時給を登録します。",
  constantUse: "式の3000を、波かっこで囲んだ「時給」に置き換えます。",
  constantChange: "時給を3600円に変えると、15分の費用も900円に変わります。",
  summary: "費用を集計します。",
  summaryHow: "表の下で、費用の列は合計を、時間の列は平均を選びます。",
  summaryFilter: "担当を佐藤さんに絞り込みます。",
  summaryResult: "佐藤さんの合計は3900円です。",
  repeats: "担当ごとにまとめて見ます。",
  repeatsHow: "見出しを右クリックして、グループ化します。",
  repeatsMore: "日付も同じように、上の行と同じ値を隠します。",
  repeatsSelect: "セルを選ぶと、隠れていた名前が見えます。",
  activeBands: "「表示」で「行と列の強調」をオンにすると、選んだセルの行と列を目で追えます。",
  panel: "問い合わせの本文を読みます。",
  panelRead: "セルを選んで右パネルを開きます。「セルの値」は文章に合わせて広がり、改行もそのまま読めます。",
  panelEdit: "この欄に対応内容を追記し、マックではコマンドとエンターで確定します。",
  decode: "リンク先を確認します。",
  decodeBefore: "記号と英数字で表示されたアドレスを選びます。",
  decodeAfter: "右クリックで「デコード」を選ぶと、日本語に戻ります。",
  move: "列の順番を整えます。",
  moveHow: "「種類」の列を選び、見出しを左端までドラッグします。",
  transpose: "横に長い表を縦に読みます。",
  transposeHow: "行と列を入れ替えると、読み取り専用になります。",
  transposeNote: "もう一度押すと、元の表示に戻って編集できます。",
  save: "数式や定数を残すには、Bluut 形式で保存します。",
  end: "Bluut はブラウザで無料で使えます。",
} as const;

export type NarrationKey = keyof typeof NARRATION;

/**
 * VOICEVOX のユーザー辞書に登録する読み（build.ts が撮る前に登録・更新する。開発者の Mac の VOICEVOX に残る）。
 * priority は 10（いちばん強く）。弱いと「重複データ」「一行で」は元の読みのままだった
 */
export const DICTIONARY: { surface: string; pronunciation: string; accentType: number }[] = [
  { surface: "行", pronunciation: "ギョウ", accentType: 1 }, // 「くだり」と読まれる
  { surface: "一行", pronunciation: "イチギョウ", accentType: 2 }, // 「いっこう」と読まれる
  { surface: "改行", pronunciation: "カイギョウ", accentType: 0 }, // 「行」を登録すると「あらためぎょう」と読まれる
  { surface: "値", pronunciation: "アタイ", accentType: 0 }, // 「ね」と読まれる
  { surface: "数値", pronunciation: "スウチ", accentType: 1 }, // 「値」を登録すると「かずあたい」と読まれる
  { surface: "重複", pronunciation: "チョウフク", accentType: 0 }, // 「じゅうふく」と読まれる
];

/**
 * 読みの確認表：文にこの言葉があれば、読み（VOICEVOX の kana から記号を除いたもの）に、この読みが同じ数だけなければならない。
 * 長い言葉から順に確かめ、確かめた部分は外す（「改行」「一行」「集計行」を確かめてから、残りの「行」を確かめる）。
 * 読みの長音は VOICEVOX の書き方（「計」→ ケエ）に合わせる
 */
export const READINGS: { surface: string; kana: string }[] = [
  { surface: "Bluut", kana: "ブルウト" },
  { surface: "30分", kana: "サンジュップン" },
  { surface: "集計行", kana: "シュウケエギョウ" },
  { surface: "一行", kana: "イチギョウ" },
  { surface: "改行", kana: "カイギョ" },
  { surface: "数値", kana: "スウチ" },
  { surface: "重複", kana: "チョウフク" },
  { surface: "止めます", kana: "トメマス" },
  { surface: "値", kana: "アタイ" },
  { surface: "行", kana: "ギョウ" },
];
