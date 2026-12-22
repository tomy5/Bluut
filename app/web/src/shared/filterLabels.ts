import { locale, msg } from "./i18n";
import type { FilterCondition, RelativePeriod } from "./protocol";

const labels = {
  ja: {
    title: "詳細フィルター", save: "条件を保存", add: "条件を追加", addGroup: "グループを追加",
    or: "または", and: "かつ", matching: "該当する行", relative: "相対期間",
    notEquals: "等しくない", gt: "より大きい", lt: "より小さい", outside: "範囲外",
    periods: {
      today: "今日", yesterday: "昨日", thisWeek: "今週", lastWeek: "先週",
      thisMonth: "今月", lastMonth: "先月", thisYear: "今年", lastYear: "昨年",
      last7: "過去7日間", last30: "過去30日間",
    } satisfies Record<RelativePeriod, string>,
  },
  en: {
    title: "Advanced filter", save: "Save conditions", add: "Add condition", addGroup: "Add group",
    or: "OR", and: "AND", matching: "Matching rows", relative: "Relative dates",
    notEquals: "Does not equal", gt: "Greater than", lt: "Less than", outside: "Outside range",
    periods: {
      today: "Today", yesterday: "Yesterday", thisWeek: "This week", lastWeek: "Last week",
      thisMonth: "This month", lastMonth: "Last month", thisYear: "This year", lastYear: "Last year",
      last7: "Last 7 days", last30: "Last 30 days",
    } satisfies Record<RelativePeriod, string>,
  },
  zh: {
    title: "高级筛选", save: "保存条件", add: "添加条件", addGroup: "添加组",
    or: "或", and: "且", matching: "匹配行数", relative: "相对日期",
    notEquals: "不等于", gt: "大于", lt: "小于", outside: "范围外",
    periods: {
      today: "今天", yesterday: "昨天", thisWeek: "本周", lastWeek: "上周",
      thisMonth: "本月", lastMonth: "上月", thisYear: "今年", lastYear: "去年",
      last7: "过去7天", last30: "过去30天",
    } satisfies Record<RelativePeriod, string>,
  },
  fr: {
    title: "Filtre avancé", save: "Enregistrer les critères", add: "Ajouter un critère", addGroup: "Ajouter un groupe",
    or: "OU", and: "ET", matching: "Lignes correspondantes", relative: "Dates relatives",
    notEquals: "Différent de", gt: "Supérieur à", lt: "Inférieur à", outside: "Hors intervalle",
    periods: {
      today: "Aujourd’hui", yesterday: "Hier", thisWeek: "Cette semaine", lastWeek: "Semaine dernière",
      thisMonth: "Ce mois-ci", lastMonth: "Mois dernier", thisYear: "Cette année", lastYear: "Année dernière",
      last7: "7 derniers jours", last30: "30 derniers jours",
    } satisfies Record<RelativePeriod, string>,
  },
  de: {
    title: "Erweiterter Filter", save: "Bedingungen speichern", add: "Bedingung hinzufügen", addGroup: "Gruppe hinzufügen",
    or: "ODER", and: "UND", matching: "Passende Zeilen", relative: "Relativer Zeitraum",
    notEquals: "Ungleich", gt: "Größer als", lt: "Kleiner als", outside: "Außerhalb des Bereichs",
    periods: {
      today: "Heute", yesterday: "Gestern", thisWeek: "Diese Woche", lastWeek: "Letzte Woche",
      thisMonth: "Dieser Monat", lastMonth: "Letzter Monat", thisYear: "Dieses Jahr", lastYear: "Letztes Jahr",
      last7: "Letzte 7 Tage", last30: "Letzte 30 Tage",
    } satisfies Record<RelativePeriod, string>,
  },
  it: {
    title: "Filtro avanzato", save: "Salva condizioni", add: "Aggiungi condizione", addGroup: "Aggiungi gruppo",
    or: "O", and: "E", matching: "Righe corrispondenti", relative: "Date relative",
    notEquals: "Diverso da", gt: "Maggiore di", lt: "Minore di", outside: "Fuori intervallo",
    periods: {
      today: "Oggi", yesterday: "Ieri", thisWeek: "Questa settimana", lastWeek: "Settimana scorsa",
      thisMonth: "Questo mese", lastMonth: "Mese scorso", thisYear: "Quest’anno", lastYear: "Anno scorso",
      last7: "Ultimi 7 giorni", last30: "Ultimi 30 giorni",
    } satisfies Record<RelativePeriod, string>,
  },
  ko: {
    title: "고급 필터", save: "조건 저장", add: "조건 추가", addGroup: "그룹 추가",
    or: "또는", and: "그리고", matching: "일치하는 행", relative: "상대 날짜",
    notEquals: "같지 않음", gt: "초과", lt: "미만", outside: "범위 밖",
    periods: {
      today: "오늘", yesterday: "어제", thisWeek: "이번 주", lastWeek: "지난주",
      thisMonth: "이번 달", lastMonth: "지난달", thisYear: "올해", lastYear: "작년",
      last7: "지난 7일", last30: "지난 30일",
    } satisfies Record<RelativePeriod, string>,
  },
  es: {
    title: "Filtro avanzado", save: "Guardar condiciones", add: "Añadir condición", addGroup: "Añadir grupo",
    or: "O", and: "Y", matching: "Filas coincidentes", relative: "Fechas relativas",
    notEquals: "Distinto de", gt: "Mayor que", lt: "Menor que", outside: "Fuera del intervalo",
    periods: {
      today: "Hoy", yesterday: "Ayer", thisWeek: "Esta semana", lastWeek: "Semana pasada",
      thisMonth: "Este mes", lastMonth: "Mes pasado", thisYear: "Este año", lastYear: "Año pasado",
      last7: "Últimos 7 días", last30: "Últimos 30 días",
    } satisfies Record<RelativePeriod, string>,
  },
};

export const filterLabels = () => labels[locale];

export function filterKindLabel(kind: FilterCondition["kind"]): string {
  switch (kind) {
    case "eq": return msg.filter.kinds.equals;
    case "ne": return filterLabels().notEquals;
    case "gte": return msg.filter.atLeast;
    case "lte": return msg.filter.atMost;
    case "startsWith": return msg.find.modes.prefix;
    case "endsWith": return msg.find.modes.suffix;
    case "regex": return msg.validation.regex;
    case "validationErrors": return msg.validation.violations;
    case "notEquals":
    case "relative":
    case "gt":
    case "lt":
    case "outside": return filterLabels()[kind];
    default: return msg.filter.kinds[kind];
  }
}
