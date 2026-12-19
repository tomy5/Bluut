/** ビルドしたときに vite.config.ts の define で埋める、アプリのバージョン（ヘルプの「バージョン」に出す） */
declare const __APP_BUILD__: {
  /** Web 版とデスクトップ版で共通の app/web/package.json の version */
  version: string;
  /** 区切りの版そのもののビルドか（コミットにタグ v{version} が付いている）。false なら、そのあとの変更を含むビルド */
  released: boolean;
  /** ビルドしたコミット（短い形。git がなければ空） */
  commit: string;
  /** ビルドした日（日本時間、ISO の形 2026-12-10） */
  date: string;
};
