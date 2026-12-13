import { locale } from ".";

const messages = {
  ja: {
    edit: "コードの変更",
    invalid: "コードの形式を確認してください。自作関数は32,768文字まで、マクロは32件まで、各64,000文字までです。マクロ名は重複しない1〜64文字で指定してください。",
    missing: "実行するマクロが見つかりません。",
    format: "コードを残すには、Frogel 形式で保存してください。",
  },
  en: {
    edit: "Edit code",
    invalid: "Check the code format. Functions may use up to 32,768 characters in total. Use up to 32 macros of 64,000 characters each, with unique names of 1–64 characters.",
    missing: "The selected macro was not found.",
    format: "Save in Frogel format to keep your code.",
  },
  zh: {
    edit: "修改代码",
    invalid: "请检查代码格式。自定义函数总长度不能超过 32,768 个字符。最多可创建 32 个宏，每个宏最多 64,000 个字符。宏名称须唯一，长度为 1 至 64 个字符。",
    missing: "找不到要运行的宏。",
    format: "请保存为 Frogel 格式以保留代码。",
  },
  fr: {
    edit: "Modification du code",
    invalid: "Vérifiez le format du code. Limites : 32 768 caractères pour les fonctions et 32 macros de 64 000 caractères chacune. Utilisez des noms de macro uniques de 1 à 64 caractères.",
    missing: "La macro sélectionnée est introuvable.",
    format: "Enregistrez au format Frogel pour conserver le code.",
  },
};

export const scriptMessages = () => messages[locale];
