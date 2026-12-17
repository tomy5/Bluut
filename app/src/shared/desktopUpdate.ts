export type UpdateState = { kind: "downloading" | "ready" | "manual"; version: string };

declare global {
  interface Window {
    bluutUpdates?: {
      subscribe(listener: (state: UpdateState) => void): () => void;
      apply(): Promise<boolean>;
    };
    bluutCanRestart?: () => boolean;
  }
}
