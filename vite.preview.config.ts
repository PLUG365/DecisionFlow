// 見た目の確認用（開発専用）：Power Apps SDK の境目（getClient / getContext）だけを見本データに差し替え、
// アプリ全体を手元のブラウザで動かす。Dataverse には一切つながない。本番ビルド（vite.config.ts）には影響しない。
// 承認グループの画面を見るときは VITE_DECISIONFLOW_APPROVAL_GROUPS=1 を付けて起動する。
import { defineConfig } from "vite"
import path from "path"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { fileURLToPath } from "node:url"

const fake = (file: string) => fileURLToPath(new URL(`./src/preview/${file}`, import.meta.url))
// SDK のモジュール名に完全一致させる（サブパスの型 import は差し替えない）
const exactly = (specifier: string) => new RegExp(`^${specifier.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}$`)

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: exactly("@microsoft/power-apps/data"), replacement: fake("fakePowerAppsData.ts") },
      { find: exactly("@microsoft/power-apps/app"), replacement: fake("fakePowerAppsApp.ts") },
      { find: "@", replacement: path.resolve(__dirname, "./src") },
    ],
  },
  // 手元だけで待ち受ける（ループバック）。本番の開発サーバーとは別のポート。
  server: { host: "127.0.0.1", port: 5174, strictPort: true },
})
