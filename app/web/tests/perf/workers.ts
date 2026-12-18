import type { Page } from "@playwright/test";

export async function trackWorkers(page: Page, name: string) {
  const session = await page.context().newCDPSession(page);
  const active = new Set<string>();
  let created = 0;
  let destroyed = 0;
  let peak = 0;
  // 起動直後は URL が未確定のことがある。更新通知との二重計上を避ける。
  function observe({ targetInfo }: { targetInfo: { type: string; url: string; targetId: string } }) {
    if (targetInfo.type !== "worker" || !targetInfo.url.includes(name) || active.has(targetInfo.targetId)) return;
    active.add(targetInfo.targetId);
    created++;
    peak = Math.max(peak, active.size);
  }
  session.on("Target.targetCreated", observe);
  session.on("Target.targetInfoChanged", observe);
  session.on("Target.targetDestroyed", ({ targetId }) => {
    if (active.delete(targetId)) destroyed++;
  });
  await session.send("Target.setDiscoverTargets", { discover: true });
  return async () => {
    // 計測を終えてから、遅れて届く破棄通知を最大1秒待つ。
    for (let i = 0; active.size && i < 20; i++) await new Promise(resolve => setTimeout(resolve, 50));
    await session.detach();
    return { created, destroyed, peak, active: active.size };
  };
}
