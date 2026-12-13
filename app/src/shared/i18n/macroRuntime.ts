import { locale } from "./index";

const errors = {
  ja: {
    entry: "ブックを受け取る同期関数 main を1つ定義してください",
    imports: "読み込めるのは frogel の型定義だけです",
    invalid: "マクロの引数または戻り値を確認してください",
    source: "マクロは64,000文字以内で記述してください",
    limit: "マクロの時間または処理量の上限に達しました。処理を分けてください",
    breakpoint: "この行では停止できません。main 内の文の先頭行を選んでください。",
    cancelled: "マクロを中止しました。変更は反映されていません。",
    failed: "マクロを実行できませんでした",
    type: "マクロの型または構文に誤りがあります",
  },
  en: {
    entry: "Define one synchronous main function that accepts the workbook",
    imports: "Only type imports from frogel are allowed",
    invalid: "Check the macro arguments and return value",
    source: "Limit the macro to 64,000 characters",
    limit: "Macro time or work limit reached. Split the operation into smaller steps",
    breakpoint: "Choose the first line of a statement in main. Cannot pause on line",
    cancelled: "Macro stopped. No changes were applied.",
    failed: "Could not run the macro",
    type: "Check the types and syntax in the macro",
  },
  zh: {
    entry: "请定义一个接收工作簿的同步函数 main",
    imports: "只能从 frogel 导入类型",
    invalid: "请检查宏的参数和返回值",
    source: "宏不能超过 64,000 个字符",
    limit: "宏已达到时间或处理量上限。请分步处理",
    breakpoint: "请选择 main 中语句的起始行。无法在以下行暂停",
    cancelled: "宏已中止。未应用任何更改。",
    failed: "宏运行失败",
    type: "请检查宏的类型和语法",
  },
  fr: {
    entry: "Définissez une seule fonction synchrone main recevant le classeur",
    imports: "Seuls les types de frogel peuvent être importés",
    invalid: "Vérifiez les arguments et la valeur de retour de la macro",
    source: "Limitez la macro à 64 000 caractères",
    limit: "Durée ou volume de traitement dépassé. Divisez la macro en plusieurs étapes",
    breakpoint: "Choisissez le début d’une instruction de main. Arrêt impossible à la ligne",
    cancelled: "Macro interrompue. Aucune modification appliquée.",
    failed: "Impossible d’exécuter la macro",
    type: "Vérifiez les types et la syntaxe de la macro",
  },
};

export const runtimeMessages = () => errors[locale];
