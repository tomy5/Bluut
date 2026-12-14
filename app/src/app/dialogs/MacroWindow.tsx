import { useEffect, useRef, useState } from "react";
import { locale, msg } from "../../shared/i18n";
import { debugMessages } from "../../shared/i18n/debug";
import type { BookScripts, MacroPause, MacroTarget } from "../../shared/protocol";
import { message } from "../appText";
import { ScriptsDialog, type ScriptActions } from "./ScriptsDialog";

type Macros = BookScripts["macros"];
type Request = { type: "apply"; macros: Macros } | { type: "run"; target: MacroTarget; lines: number[] }
  | { type: "resume"; proceed: boolean } | { type: "close" };
type Result = { log: string; error?: string };
type Reply = { type: "ready"; macros: Macros; title: string } | { type: "disconnect" }
  | { type: "paused"; state: MacroPause } | { type: "result"; result: Result };

const prefix = "#macro-editor-";
export const isMacroWindow = location.hash.startsWith(prefix);

// ブックごとに1本の専用ポートだけを渡す。ブック本体と実行環境は親に残す。
export function openMacroWindow(title: string, scripts: BookScripts | undefined,
  actions: ScriptActions, prepare: () => Promise<boolean>, setLocked: (locked: boolean) => void) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("lang", locale);
  url.hash = prefix + crypto.getRandomValues(new Uint32Array(4)).join("-");
  const child = window.open(url.href, "_blank", "popup,width=900,height=780,resizable=yes,scrollbars=yes");
  if (!child || child.closed) return null;
  const { port1, port2 } = new MessageChannel();
  const send = (reply: Reply) => port1.postMessage(reply);
  let macros = scripts?.macros ?? [];
  let closed = false;
  let pending = false;
  let resume: ((proceed: boolean) => void) | undefined;
  function disconnect() {
    if (closed) return;
    closed = true;
    resume?.(false);
    send({ type: "disconnect" });
    port1.close();
    port2.close();
    window.removeEventListener("message", connect);
    window.removeEventListener("pagehide", disconnect);
    clearInterval(timer);
  }
  const connect = (event: MessageEvent) => {
    if (event.origin !== location.origin || event.source !== child || event.data !== url.hash) return;
    window.removeEventListener("message", connect);
    child.postMessage(url.hash, location.origin, [port2]);
    send({ type: "ready", macros, title });
  };
  const timer = window.setInterval(() => { if (child.closed) disconnect(); }, 500);
  window.addEventListener("pagehide", disconnect);
  window.addEventListener("message", connect);
  port1.onmessage = async ({ data }: MessageEvent<Request>) => {
    if (closed) return;
    if (data.type === "close") return disconnect();
    if (data.type === "resume") {
      resume?.(data.proceed);
      resume = undefined;
      return;
    }
    if (pending) return;
    pending = true;
    let locked = false;
    try {
      if (!await prepare()) throw new Error(debugMessages().busy);
      if (closed) return;
      setLocked(true);
      locked = true;
      if (data.type === "apply") {
        await actions.onApply({ functions: "", macros: data.macros }, macros);
        macros = data.macros;
        send({ type: "result", result: { log: "" } });
      } else {
        const result = await actions.onRun(data.target, data.lines, (state) => new Promise<boolean>((resolve) => {
          if (closed) return resolve(false);
          resume = resolve;
          send({ type: "paused", state });
        }), macros);
        send({ type: "result", result });
      }
    } catch (e) {
      send({ type: "result", result: { error: message(e), log: "" } });
    } finally {
      pending = false;
      if (locked) setLocked(false);
    }
  };
  return {
    disconnect,
    focus() {
      if (closed || child.closed) return false;
      child.focus();
      return true;
    },
    check(next: BookScripts | undefined) {
      if (!closed && JSON.stringify(next?.macros ?? []) !== JSON.stringify(macros)) disconnect();
    },
  };
}

export function MacroWindow() {
  const [scripts, setScripts] = useState<BookScripts>();
  const [offline, setOffline] = useState(false);
  const port = useRef<MessagePort | null>(null);
  const pending = useRef<{ finish: (r: Result) => void; pause?: (s: MacroPause) => Promise<boolean> } | null>(null);
  useEffect(() => {
    const owner = window.opener;
    function disconnect() {
      port.current?.close();
      port.current = null;
      pending.current?.finish({ log: "", error: debugMessages().offline });
      pending.current = null;
      setOffline(true);
      clearInterval(timer);
    }
    const timer = window.setInterval(() => { if (!owner || owner.closed) disconnect(); }, 500);
    function connect(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== owner || event.data !== location.hash || !event.ports[0]) return;
      window.removeEventListener("message", connect);
      clearTimeout(timeout);
      const link = event.ports[0];
      port.current = link;
      link.onmessage = async ({ data }: MessageEvent<Reply>) => {
        if (data.type === "disconnect") return disconnect();
        if (data.type === "ready") {
          document.title = msg.scripts.macros + " — " + data.title + " — Frogel";
          setScripts({ functions: "", macros: data.macros });
        } else if (data.type === "paused") {
          const proceed = await pending.current?.pause?.(data.state) ?? false;
          link.postMessage({ type: "resume", proceed } satisfies Request);
        } else {
          pending.current?.finish(data.result);
          pending.current = null;
        }
      };
    }
    const timeout = window.setTimeout(disconnect, 8000);
    const leave = () => {
      window.removeEventListener("message", connect);
      clearTimeout(timeout);
      clearInterval(timer);
      port.current?.postMessage({ type: "close" } satisfies Request);
      port.current?.close();
    };
    window.addEventListener("message", connect);
    window.addEventListener("pagehide", leave);
    owner?.postMessage(location.hash, location.origin);
    return () => { leave(); window.removeEventListener("pagehide", leave); };
  }, []);

  function request(data: Request, pause?: (state: MacroPause) => Promise<boolean>) {
    return new Promise<Result>((finish) => {
      if (!port.current) throw new Error(debugMessages().offline);
      pending.current = { finish, ...(pause && { pause }) };
      port.current.postMessage(data);
    });
  }
  if (!scripts) return <p role="status">{offline ? debugMessages().offline : msg.scripts.pending}</p>;
  return <div className="macro-window">
    <ScriptsDialog mode="macros" scripts={scripts} offline={offline}
      onApply={async (next) => {
        const result = await request({ type: "apply", macros: next.macros });
        if (result.error) throw new Error(result.error);
        setScripts(next);
      }}
      onRun={(target, lines, pause) => request({ type: "run", target, lines }, pause)}
      onClose={() => window.close()} />
  </div>;
}
