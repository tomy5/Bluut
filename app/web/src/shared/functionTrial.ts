import type { Locale } from "./i18n";

export type FunctionTrial = {
  locale: Locale;
  source: string;
  name: string;
  args: (string | number | boolean)[];
};
export type TrialResult = { value: string } | { error: string };
