import { locale } from ".";

const errors = {
  ja: {
    location: (line: number, column: number) => `${line}行${column}列`,
    syntax: "TypeScript の構文を確認してください。",
    declaration: "名前付きの関数を function で定義してください。",
    type: "引数と戻り値の型は number、string、boolean のいずれかにしてください。",
    name: "関数名は半角英字か下線で始め、半角英数字と下線で書いてください。既存の名前は使えません。",
    variable: "引数や定数の名前を確認してください。重複や未定義の名前は使えません。",
    mismatch: "式の型が合いません。演算子、引数、戻り値の型を確認してください。",
    result: "すべての分岐で値を返してください。",
    unsupported: "この構文は自作関数で使えません。const、if、return と基本的な演算を使ってください。",
    limit: "関数の定義が長すぎるか複雑すぎます。定義や引数を減らしてください。",
  },
  en: {
    location: (line: number, column: number) => `Line ${line}, column ${column}`,
    syntax: "Check the TypeScript syntax.",
    declaration: "Use function to define a named function.",
    type: "Specify number, string or boolean for each parameter and the return type.",
    name: "Start the function name with an ASCII letter or underscore. Use only ASCII letters, digits and underscores. Choose an unused name.",
    variable: "Check the parameter and constant names. Duplicate and undefined names are not allowed.",
    mismatch: "Type mismatch. Check operators, arguments and the return type.",
    result: "Return a value in every branch.",
    unsupported: "Unsupported syntax in a custom function. Use const, if, return and basic operators.",
    limit: "Function definitions are too long or complex. Reduce the number of definitions or parameters.",
  },
  zh: {
    location: (line: number, column: number) => `第 ${line} 行第 ${column} 列`,
    syntax: "请检查 TypeScript 语法。",
    declaration: "请用 function 定义具名函数。",
    type: "参数和返回值类型必须为 number、string 或 boolean。",
    name: "函数名只能包含半角英文字母、数字和下划线，不能以数字开头，也不能与已有名称重复。",
    variable: "请检查参数和常量的名称，不能使用重复或未定义的名称。",
    mismatch: "类型不匹配。请检查运算符、参数和返回值类型。",
    result: "请在每个分支中返回一个值。",
    unsupported: "自定义函数不支持此语法。请使用 const、if、return 和基本运算符。",
    limit: "函数定义过长或过于复杂。请减少定义或参数的数量。",
  },
  fr: {
    location: (line: number, column: number) => `Ligne ${line}, colonne ${column}`,
    syntax: "Vérifiez la syntaxe TypeScript.",
    declaration: "Utilisez function pour définir une fonction nommée.",
    type: "Précisez le type de chaque paramètre et du résultat avec number, string ou boolean.",
    name: "Utilisez un nom disponible composé de lettres ASCII, de chiffres et de traits de soulignement, sans chiffre initial.",
    variable: "Vérifiez les noms des paramètres et constantes. Les doublons et les noms non définis sont interdits.",
    mismatch: "Types incompatibles. Vérifiez les opérateurs, les arguments et le type de retour.",
    result: "Renvoyez une valeur dans chaque branche.",
    unsupported: "Syntaxe non prise en charge dans une fonction personnalisée. Utilisez const, if, return et les opérateurs de base.",
    limit: "Les définitions sont trop longues ou complexes. Réduisez le nombre de définitions ou de paramètres.",
  },
};

export const functionErrors = () => errors[locale];
