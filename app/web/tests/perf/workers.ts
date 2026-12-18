import type { Page } from "@playwright/test";

export async function trackWorkers(page: Page, name: string) {
  const session = await page.context().newCDPSession(page);
  const children = new Set<string>();
  session.on("Target.targetInfoChanged", ({ targetInfo }) => {
    if (targetInfo.type === "worker" && targetInfo.url.includes(name)) children.add(targetInfo.targetId);
  });
  await session.send("Target.setDiscoverTargets", { discover: true });
  return children;
}
