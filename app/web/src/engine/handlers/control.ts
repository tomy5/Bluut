import { msg } from "../../shared/i18n";

export const cancelled = () => ({ ok: false, cancelled: true, message: msg.filter.cancel } as const);

/** ほかのメッセージに順番を譲る（setTimeout より待ちが短い） */
export function yieldToEvents(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
