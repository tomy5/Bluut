import { locale } from ".";

const labels = {
  ja: ["コード補完", "コードの診断", "コード補完と診断を利用できません", "整形", "折りたたむ", "展開"],
  en: ["Code completion", "Diagnostics", "Code completion and diagnostics are unavailable", "Format", "Fold", "Expand"],
  zh: ["代码补全", "诊断", "代码补全和诊断不可用", "格式化", "折叠", "展开"],
  fr: ["Complétion du code", "Diagnostics", "Complétion du code et diagnostics indisponibles", "Formater", "Replier", "Déplier"],
  de: ["Codevervollständigung", "Diagnose", "Codevervollständigung und Diagnose sind nicht verfügbar", "Formatieren", "Einklappen", "Ausklappen"],
  it: ["Completamento del codice", "Diagnostica", "Completamento del codice e diagnostica non disponibili", "Formatta", "Comprimi", "Espandi"],
  ko: ["코드 자동 완성", "진단", "코드 자동 완성과 진단을 사용할 수 없습니다", "서식 지정", "접기", "펼치기"],
  es: ["Autocompletar código", "Diagnósticos", "Autocompletado y diagnósticos no disponibles", "Formatear", "Plegar", "Expandir"],
} as const;

export const macroHintLabels = () => labels[locale];
