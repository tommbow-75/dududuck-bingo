# 同樂賓果

## 本機開發

安裝 Node.js、Java 21 與專案相依套件。

```sh
npm ci
npx playwright install chromium
npm test
```

測試會以 Firebase 的示範專案啟動匿名登入及 Realtime Database 模擬器，再用獨立的手機瀏覽器工作階段驗證房間流程。

手動試玩時，在兩個終端機分別執行下列指令，再開啟開發伺服器顯示的網址。

```sh
npx firebase emulators:start --project demo-dududuck-bingo --only auth,database
npm run dev -- --mode emulator --host 127.0.0.1
```

## Firebase Hosting 部署

在 Firebase 專案啟用匿名登入及預設 Realtime Database，並設定 Hosting。網頁會讀取 Hosting 提供的 Firebase 設定。

如果 Hosting 設定沒有提供 Realtime Database 網址，在建置前把 Firebase 主控台顯示的網址填入專案根目錄的 `.env.production.local`。此設定會優先使用。

```dotenv
VITE_FIREBASE_DATABASE_URL=https://YOUR_DATABASE_HOST
```

```sh
npm run build
npx firebase deploy --only hosting,database --project YOUR_PROJECT_ID
```
