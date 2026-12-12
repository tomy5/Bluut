// 「不具合を報告」：GitHub の Issue の入力画面を、環境の情報と書く欄を入れた形で開くためのアドレスを作る。
// Issue はだれでも読めるので、ブックの名前・表の中身は受け取らない作りにしてある

import { LOCALES, msg, type Locale } from "../shared/i18n";

/** ソースコードを公開している GitHub のページ */
export const GITHUB_URL = "https://github.com/tomy5/frogel";

export type BugReportInfo = {
  build: { version: string; commit: string; date: string };
  /** navigator.userAgent。ブラウザと OS の名前・版が入っている。読み違えないよう、解析せずにそのまま入れる */
  userAgent: string;
  locale: Locale;
};

/** Issue の入力画面のアドレス。文章は今の画面の言葉で入れる */
export function bugReportUrl({ build, userAgent, locale }: BugReportInfo): string {
  const b = msg.bugReport;
  const body = [
    `<!-- ${b.publicNote} -->`,
    `## ${b.what}`,
    "",
    `## ${b.steps}`,
    "1. ",
    `## ${b.expected}`,
    "",
    `## ${b.environment}`,
    [
      `- Frogel: ${build.version} (${[build.date, build.commit].filter(Boolean).join(", ")})`,
      `- ${b.browser}: ${userAgent}`,
      `- ${b.language}: ${LOCALES.find((l) => l.id === locale)?.name ?? locale}`,
    ].join("\n"),
  ].join("\n\n");
  return `${GITHUB_URL}/issues/new?${new URLSearchParams({ body })}`;
}
