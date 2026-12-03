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

## 房主帳號與 Spark 設定

正式專案選擇 Spark 方案。於 Firebase Authentication 的「登入方式」啟用匿名登入及 Google，Google 登入需設定專案支援電子郵件。於 Authentication 的「設定 → 授權網域」加入實際 Hosting 網域與使用的自訂網域。

房主在首頁按「Google 登入房主」，完成登入後畫面會顯示帳號與 UID。第一次尚未獲准時，將此 UID 提供給專案管理者。管理者在 Realtime Database 主控台新增 `approvedHosts/<UID>`，值設為布林值 `true`，再請房主重新整理首頁。開房規則同時檢查 Google 登入提供者與這份 UID 名單。移除核准值後，該帳號無法建立新房間，既有房間仍由原房主持有。

這份核准名單由專案管理者在主控台維護。資料庫規則拒絕所有應用程式客戶端修改名單。`.env` 中的前端變數會隨網頁發布，UID 核准以 Firebase 資料庫及規則為準。

玩家仍可掃 QR Code，以匿名身分輸入暱稱入房。房主登入只在首頁點按時啟動，玩家的入房與恢復棋盤流程沿用原本身分。房主返回原房間網址時，必須使用建立該房間的同一登入身分。

Google 彈出登入視窗若被瀏覽器封鎖，先允許本網站開啟彈出視窗，再重試。網頁只在房主要求登入時載入 Google 登入視窗所需的解析器。

本機測試以 Authentication Emulator 的 Google 模擬帳號及管理端資料種子建立核准名單，正式規則維持相同的 UID 檢查。測試用管理端權杖只可用於本機 Emulator。正式 Google 登入提供者、支援電子郵件、授權網域及實際房主 UID，需在使用者的 Firebase 專案設定後進行實機驗證。
