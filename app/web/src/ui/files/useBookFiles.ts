import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Busy } from "../actions/context";
import { BookFiles, type BookFilesUi } from "./bookFiles";
import { browserFileAccess } from "./fileAccess";
import { readSampleParam } from "./sample";

export function useBookFiles(ready: boolean, createUi: () => Omit<BookFilesUi, "headerProgress">) {
  // 保存中も入力できるよう、進捗はヘッダーに表示する。
  const [headerTask, setHeaderTask] = useState<Busy | null>(null);
  const headerTaskIdRef = useRef(0);
  const headerProgress = useCallback((label: string, cancel?: () => void) => {
    const id = ++headerTaskIdRef.current;
    setHeaderTask({ label, loaded: 0, total: 0, ...(cancel && { cancel }) });
    return {
      progress: (loaded: number, total: number) => {
        if (headerTaskIdRef.current === id) setHeaderTask({ label, loaded, total, ...(cancel && { cancel }) });
      },
      done: () => {
        if (headerTaskIdRef.current === id) setHeaderTask(null);
      },
    };
  }, []);
  /** 「開く」で使う（専用ファイル・Excel・CSV・TSV） */
  const openFileInput = useRef<HTMLInputElement>(null);
  /**
   * ファイルの出し入れ（ブラウザごとの違いはこの中）。Chrome・Edge は手元のファイルに直接保存し、
   * Safari・Firefox は、Bluut 形式（.bluut）のファイルをダウンロードする（ほかの形式も「ダウンロード」で作る）
   */
  const [access] = useState(() => browserFileAccess(() => openFileInput.current?.click()));
  const FILE_SAVE = access.canWriteInPlace;
  const [files] = useState(() => new BookFiles(access, { ...createUi(), headerProgress }));
  const filesState = useSyncExternalStore(files.subscribe, files.getState);
  const fileTarget = filesState.target;
  const downloaded = filesState.downloaded;
  const savingInBackground = filesState.saving;
  // インストールしたアプリで .bluut をダブルクリックしたときのファイルは、エンジンの準備ができてから受け取る（それまではブラウザが預かる）
  // 紹介ページの「アプリで開く」（?sample=）は、エンジンの準備ができてから1回だけ開く。?sample= はアドレスから消す
  const sampleRead = useRef(false);
  useEffect(() => {
    if (!ready) return;
    files.listenLaunch();
    if (sampleRead.current) return;
    sampleRead.current = true;
    const sample = readSampleParam(location.href);
    if (sample.cleaned !== null) history.replaceState(history.state, "", sample.cleaned);
    if (sample.path) void files.openSample(sample.path, location.href);
  }, [ready, files]);
  // 開いている .bluut が外（マクロなど）で書き換えられたら読み直す（Chrome・Edge）
  useEffect(() => {
    if (ready) return files.watchOutside();
  }, [ready, files]);
  const saveNow = files.save;
  const saveToFile = files.download;

  return {
    files, csvSource: filesState.csvSource, openFileInput, FILE_SAVE, headerTask,
    fileTarget, downloaded, savingInBackground, saveNow, saveToFile,
  };
}
