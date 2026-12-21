import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { locale, msg } from "../../shared/i18n";
import type { FunctionInfo } from "../../shared/functionInfo";
import type { FunctionTrial, TrialResult } from "../../shared/functionTrial";
import { MAX_TEXT_LENGTH } from "../../shared/textLimit";
import { MacroIcon } from "../components/icons";
import "../styles/functionTrial.css";

const labels = {
  ja: ["テストする関数", "結果", "数値を入力してください", "すべての関数を削除"],
  en: ["Function to test", "Result", "Enter a number", "Delete all functions"],
  zh: ["测试函数", "结果", "请输入数字", "删除所有函数"],
  de: ["Funktion testen", "Ergebnis", "Zahl eingeben", "Alle Funktionen löschen"],
  fr: ["Fonction à tester", "Résultat", "Saisissez un nombre", "Supprimer toutes les fonctions"],
  it: ["Funzione da provare", "Risultato", "Inserisci un numero", "Elimina tutte le funzioni"],
  ko: ["테스트할 함수", "결과", "숫자를 입력하세요", "모든 함수 삭제"],
  es: ["Función que probar", "Resultado", "Introduce un número", "Eliminar todas las funciones"],
} as const;
export const removeAllLabel = () => labels[locale][3];

type Props = {
  source: string;
  functions: readonly FunctionInfo[];
  input: RefObject<HTMLTextAreaElement | null>;
  locked: boolean;
  ready: boolean;
  selected: string;
  setSelected: (name: string) => void;
};

export function FunctionTrialPanel({ source, functions, input, locked, ready, selected, setSelected }: Props) {
  const [choice, resultLabel, invalid] = labels[locale];
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<TrialResult | null>(null);
  const worker = useRef<Worker | null>(null);
  const timeout = useRef<number | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const requested = useRef(false);
  const fn = functions.find(f => f.name === selected) ?? functions[0];
  const key = (name: string, type: string) => [fn?.name, name, type].join(":");

  // 別の下書きや引数に切り替えたら、古い値は表示しない。
  useEffect(() => {
    setResult(null);
    setRunning(false);
    return () => {
      clearTimeout(timeout.current);
      worker.current?.terminate();
      worker.current = null;
      requested.current = false;
    };
  }, [source, selected, values]);

  function run() {
    if (locked || running) return;
    if (!ready) { requested.current = true; return; }
    if (!fn) return;
    const args: FunctionTrial["args"] = [];
    for (const p of fn.params) {
      const text = values[key(p.name, p.type)] ?? "";
      if (p.type === "number") {
        const n = Number(text);
        if (!text.trim() || !Number.isFinite(n)) {
          setResult({ error: p.name + " — " + invalid });
          return;
        }
        args.push(n);
      } else args.push(p.type === "boolean" ? text === "true" : text);
    }
    const failed = () => finish({ error: msg.scripts.editorFailed });
    function finish(data: TrialResult) {
      clearTimeout(timeout.current);
      worker.current?.terminate();
      worker.current = null;
      setRunning(false);
      setResult(data);
    }
    setRunning(true);
    setResult(null);
    try {
      const service = new Worker(new URL("../../engine/formula/trialWorker.ts", import.meta.url), { type: "module" });
      worker.current = service;
      service.onmessage = ({ data }: MessageEvent<TrialResult>) => {
        if (worker.current === service) finish(data);
      };
      service.onerror = () => { if (worker.current === service) failed(); };
      timeout.current = window.setTimeout(() => { if (worker.current === service) failed(); }, 15000);
      service.postMessage({ locale, source, name: fn.name, args } satisfies FunctionTrial);
    } catch { failed(); }
  }
  const onRun = useEffectEvent(run);
  useEffect(() => {
    if (ready && requested.current) { requested.current = false; onRun(); }
  }, [ready]);

  const onSelect = useEffectEvent(() => {
    const field = input.current;
    if (ready && field && document.activeElement === field) {
      const current = functions.find(f => f.start <= field.selectionStart && field.selectionStart <= f.end);
      if (current && current.name !== fn?.name) setSelected(current.name);
    }
  });
  useEffect(() => {
    const field = input.current;
    function select() { onSelect(); }
    function press(e: KeyboardEvent) {
      if (e.key !== "F5" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      if (!e.repeat && !e.isComposing) onRun();
    }
    field?.addEventListener("select", select);
    field?.addEventListener("click", select);
    field?.addEventListener("keyup", select);
    window.addEventListener("keydown", press, true);
    return () => {
      field?.removeEventListener("select", select);
      field?.removeEventListener("click", select);
      field?.removeEventListener("keyup", select);
      window.removeEventListener("keydown", press, true);
    };
  }, [input]);

  return <div className="function-trial">
    <div className="function-args">
      <select aria-label={choice} disabled={locked || !fn} value={fn?.name ?? ""} onChange={e => setSelected(e.target.value)}>
        {functions.map(f => <option key={f.name}>{f.name}</option>)}
      </select>
      <button type="button" className="btn" aria-keyshortcuts="F5" disabled={locked || running || (ready && !fn)}
        onClick={run} aria-label={msg.scripts.run}><MacroIcon kind="run"/>{msg.scripts.run} <kbd>F5</kbd></button>
      {fn?.params.map(p => {
        const id = key(p.name, p.type);
        const update = (v: string) => setValues(prev => ({ ...prev, [id]: v }));
        return <label key={id} title={p.description}>{p.name}
          {p.type === "boolean"
            ? <select disabled={locked} value={values[id] ?? "false"} onChange={e => update(e.target.value)}><option>false</option><option>true</option></select>
            : <input disabled={locked} maxLength={MAX_TEXT_LENGTH} value={values[id] ?? ""} placeholder={p.type}
              onChange={e => update(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) run(); }} />}
        </label>;
      })}
    </div>
    <div className="trial-result" data-testid="function-result" aria-live="polite">
      {running ? msg.scripts.pending : result && ("error" in result ? <span className="field-error">{result.error}</span> : <>{resultLabel} → <code>{result.value}</code></>)}
    </div>
  </div>;
}
