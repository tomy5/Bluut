/** GitHub Actions と手元のビルドで、日本時間の同じ日付を使う。 */
export function buildDate(now: Date): string {
  return now.toLocaleDateString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).replaceAll("/", "-");
}
