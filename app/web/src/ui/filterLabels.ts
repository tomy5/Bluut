import { msg } from "../shared/i18n";
import type { FilterCondition } from "../shared/protocol";

export function filterKindLabel(kind: FilterCondition["kind"]): string {
  switch (kind) {
    case "eq": return msg.filter.kinds.equals;
    case "ne": return msg.advancedFilter.notEquals;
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
    case "outside": return msg.advancedFilter[kind];
    default: return msg.filter.kinds[kind];
  }
}
