import { locale } from ".";

const labels = {
  ja: ["関数", "関数を追加", "使用箇所", "同名の関数があります", "関数を削除しますか？", "保存済みの関数を上書きしますか？", "ライブラリから削除しますか？", "保存した関数はありません"],
  en: ["Functions", "Add function", "Used by", "Function name already in use", "Delete function?", "Overwrite saved function?", "Remove from library?", "No saved functions"],
  zh: ["函数", "添加函数", "使用位置", "函数名已存在", "删除函数？", "覆盖已保存的函数？", "从库中删除？", "没有已保存的函数"],
  fr: ["Fonctions", "Ajouter une fonction", "Utilisée par", "Nom déjà utilisé", "Supprimer la fonction ?", "Écraser la fonction enregistrée ?", "Retirer de la bibliothèque ?", "Aucune fonction enregistrée"],
  de: ["Funktionen", "Funktion hinzufügen", "Verwendet von", "Funktionsname bereits vergeben", "Funktion löschen?", "Gespeicherte Funktion überschreiben?", "Aus Bibliothek entfernen?", "Keine gespeicherten Funktionen"],
  it: ["Funzioni", "Aggiungi funzione", "Usata da", "Nome già utilizzato", "Eliminare la funzione?", "Sovrascrivere la funzione salvata?", "Rimuovere dalla libreria?", "Nessuna funzione salvata"],
  ko: ["함수", "함수 추가", "사용 위치", "이미 사용 중인 함수 이름입니다", "함수를 삭제할까요?", "저장된 함수를 덮어쓸까요?", "라이브러리에서 삭제할까요?", "저장된 함수가 없습니다"],
  es: ["Funciones", "Añadir función", "Usos", "Nombre de función en uso", "¿Eliminar la función?", "¿Sobrescribir la función guardada?", "¿Quitar de la biblioteca?", "No hay funciones guardadas"],
} as const;

export const explorerLabels = () => labels[locale];
