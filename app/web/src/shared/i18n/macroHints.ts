import { locale } from ".";

const labels = {
  ja: ["コード補完", "コードの診断", "コード補完と診断を利用できません"],
  en: ["Code completion", "Diagnostics", "Code completion and diagnostics are unavailable"],
  zh: ["代码补全", "诊断", "代码补全和诊断不可用"],
  fr: ["Complétion du code", "Diagnostics", "Complétion du code et diagnostics indisponibles"],
  de: ["Codevervollständigung", "Diagnose", "Codevervollständigung und Diagnose sind nicht verfügbar"],
  it: ["Completamento del codice", "Diagnostica", "Completamento del codice e diagnostica non disponibili"],
  ko: ["코드 자동 완성", "진단", "코드 자동 완성과 진단을 사용할 수 없습니다"],
  es: ["Autocompletar código", "Diagnósticos", "Autocompletado y diagnósticos no disponibles"],
} as const;

export const macroHintLabels = () => labels[locale];
