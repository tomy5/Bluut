import { afterEach, describe, expect, it } from "vitest";
import { READY_LOCALES, msg, setLocale } from "../shared/i18n";
import { bugReportUrl } from "./bugReport";

const build = { version: "0.4.25", commit: "abc1234", date: "2026-12-12" };
const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140 & #1+2";

afterEach(() => setLocale("ja"));

describe("不具合の報告のアドレス", () => {
  it.each(READY_LOCALES)("Issue の入力画面に、書く欄と環境を、画面の言葉で入れる（%s）", async (locale) => {
    await setLocale(locale);
    const url = new URL(bugReportUrl({ build, userAgent, locale }));
    expect(url.origin + url.pathname).toBe("https://github.com/tomy5/frogel/issues/new");
    const body = url.searchParams.get("body")!;
    const b = msg.bugReport;
    for (const title of [b.what, b.steps, b.expected, b.environment]) expect(body).toContain(`## ${title}`);
    expect(body.startsWith(`<!-- ${b.publicNote} -->`)).toBe(true);
    expect(body).toContain("- Frogel: 0.4.25 (2026-12-12, abc1234)");
    // & や # があっても、途中で切れない
    expect(body).toContain(userAgent);
    // 長すぎるアドレスは GitHub が受け付けない
    expect(url.href.length).toBeLessThan(4000);
  });

  it("コミットが分からないビルドでは、日付だけを出す", () => {
    const body = new URL(bugReportUrl({ build: { ...build, commit: "" }, userAgent, locale: "ja" })).searchParams.get("body");
    expect(body).toContain("- Frogel: 0.4.25 (2026-12-12)\n");
  });
});
