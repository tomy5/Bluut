import { locale } from ".";

const messages = {
  ja: {
    edit: "コードの変更",
    invalid: "コードの形式を確認してください。ユーザー定義関数は32,768文字まで、モジュールは32件まで、各64,000文字までです。モジュール名は重複しない1〜64文字で指定してください。",
    missing: "指定したモジュールが見つかりません。",
    format: "コードを残すには、Bluut 形式で保存してください。",
  },
  en: {
    edit: "Edit code",
    invalid: "Check the code format. Functions may use up to 32,768 characters in total. Use up to 32 modules of 64,000 characters each, with unique names of 1–64 characters.",
    missing: "The selected module was not found.",
    format: "Save in Bluut format to keep your code.",
  },
  zh: {
    edit: "修改代码",
    invalid: "请检查代码格式。自定义函数总长度不能超过 32,768 个字符。最多可创建 32 个模块，每个模块最多 64,000 个字符。模块名称须唯一，长度为 1 至 64 个字符。",
    missing: "找不到要运行的模块。",
    format: "请保存为 Bluut 格式以保留代码。",
  },
  fr: {
    edit: "Modification du code",
    invalid: "Vérifiez le format du code. Limites : 32 768 caractères pour les fonctions et 32 modules de 64 000 caractères chacun. Utilisez des noms de module uniques de 1 à 64 caractères.",
    missing: "Le module sélectionné est introuvable.",
    format: "Enregistrez au format Bluut pour conserver le code.",
  },
  de: {
    edit: "Code bearbeiten",
    invalid: "Prüfen Sie das Codeformat. Für alle Funktionen zusammen sind bis zu 32.768 Zeichen zulässig. Sie können bis zu 32 Module mit je 64.000 Zeichen anlegen. Vergeben Sie eindeutige Modulnamen mit 1 bis 64 Zeichen.",
    missing: "Das ausgewählte Modul wurde nicht gefunden.",
    format: "Speichern Sie die Arbeitsmappe im Bluut-Format, um den Code zu behalten.",
  },
  it: {
    edit: "Modifica codice",
    invalid: "Controlla il formato del codice. Le funzioni possono contenere in totale fino a 32.768 caratteri. Puoi creare fino a 32 moduli di 64.000 caratteri ciascuno. Assegna a ogni modulo un nome univoco da 1 a 64 caratteri.",
    missing: "Impossibile trovare il modulo selezionato.",
    format: "Salva in formato Bluut per conservare il codice.",
  },
  ko: {
    edit: "코드 편집",
    invalid: "코드 형식을 확인하세요. 사용자 지정 함수는 모두 합쳐 32,768자까지 작성할 수 있습니다. 모듈은 최대 32개까지 만들 수 있으며 각각 64,000자까지 작성할 수 있습니다. 모듈 이름은 1~64자로 지정하고 중복되지 않게 하세요.",
    missing: "선택한 모듈을 찾을 수 없습니다.",
    format: "코드를 유지하려면 Bluut 형식으로 저장하세요.",
  },
  es: {
    edit: "Editar código",
    invalid: "Revisa el formato del código. Las funciones admiten hasta 32 768 caracteres en total. Puedes crear hasta 32 módulos de 64 000 caracteres cada uno. Asigna a cada módulo un nombre único de 1 a 64 caracteres.",
    missing: "No se encontró el módulo seleccionado.",
    format: "Guarda el libro en formato Bluut para conservar el código.",
  },
};

export const scriptMessages = () => messages[locale];
