# 部署與維運

本文件收錄 Firebase 部署、App Check、房主帳號核准、模板儲存與連線恢復的設定細節。專案概覽與快速開始見 [README](../README.md)。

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

## App Check

正式版本在初始化 Firebase 讀寫前取得 App Check 驗證。SDK 會自動附上憑證，叫號、結算、關房及期限核對的 REST 請求也會以 `X-Firebase-AppCheck` 傳送最新憑證。驗證失敗會顯示提示並暫停請求。

### 正式網站設定

1. 在 Firebase 主控台確認專案使用 Spark。在 Google Cloud 的 reCAPTCHA Enterprise 建立 Web 類型的評分金鑰，填寫 Hosting 網域與實際使用的自訂網域。
2. 在 Firebase 主控台的「Security → App Check」註冊同一個 Web 應用程式，選 reCAPTCHA Enterprise，填入網站金鑰。保持預設一小時 TTL 起步。
3. 在 `.env.production.local` 加入公開設定，再重新建置及部署。網站金鑰會隨網頁發布。

```dotenv
VITE_FIREBASE_APPCHECK_SITE_KEY=YOUR_RECAPTCHA_ENTERPRISE_SITE_KEY
```

4. 確認 Hosting 的 Firebase 設定包含該 Web 應用程式的 `appId`。先在 App Check 指標觀察合法手機請求，逐一實測開房、入房、叫號、結算、續局與關房。
5. 在 App Check 的 APIs 頁面啟用 Realtime Database 強制檢查。以無 App Check 憑證、無效憑證及合法網站各測一次，確認前兩者遭拒、合法網站可完成遊戲。觀察只註冊而尚未強制檢查時，Firebase 仍接受未驗證流量。
6. 若正常手機遭拒，檢查網站網域、金鑰與 Web 應用程式是否對應，查看驗證指標。必要時暫停強制檢查、修正後再啟用，資料庫權限規則仍需保留。

reCAPTCHA Enterprise 有每月免費評估額度，權杖更新也會使用評估。Spark 的風險分數選項較少，維持 Spark 即可使用建議的初始設定；需要付費功能時另行評估。參考 [官方設定步驟](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) 與 [配額說明](https://firebase.google.com/docs/app-check)。

### 如何確認 App Check 運作

- **網站有取得憑證：** 缺少網站金鑰時網頁會直接顯示錯誤並停止，因此正式網站能正常開房，代表金鑰已設定且初始化成功。也可在瀏覽器開發者工具的 Network 頁籤，開啟叫號或結算的 REST 請求，檢查 Request Headers 是否有 `X-Firebase-AppCheck`。
- **Firebase 主控台狀態：** 在「Security → App Check」查看 Realtime Database，「Unenforced」代表只觀察，「Enforced」才會拒絕沒有憑證的請求。同頁的指標會顯示通過驗證與未驗證請求的比例。

### 本機驗證

一般 `--mode emulator` 使用本機 Authentication、Realtime Database 模擬器，無須 App Check 憑證。App Check 專項測試以受控網路回應驗證接線與拒絕處理，模擬器無法證明正式強制檢查已生效。

連接受控 Firebase 專案驗證 debug 憑證時，使用 `--mode appcheck-debug`，並在 `.env.appcheck-debug.local` 設定網站金鑰及必要資料庫網址。此模式只允許 loopback 網址。先在 Firebase App Check 註冊 debug 憑證，再於該本機頁面的瀏覽器工作階段設定 `sessionStorage` 的 `bingo:appcheck-debug-token`，值使用受控憑證，然後重新整理。CI 可在瀏覽器啟動腳本注入同一工作階段設定，憑證由秘密管理環境提供。

除錯憑證應限制使用者並在測完後撤銷。Firebase SDK 在 debug 模式會將憑證顯示在瀏覽器 console，請將該測試階段的 console、追蹤與截圖視為含秘密的資料，避免公開或上傳。正式 build 不會讀取上述工作階段設定，遇到 Firebase 全域 debug 憑證時會停止啟動。正式部署使用一般 production build。

正式專案已接入 App Check，並以真實手機多次完整試玩。強制檢查是否啟用，以 Firebase 主控台顯示的狀態為準。

## 房主帳號與 Spark 設定

正式專案選擇 Spark 方案。於 Firebase Authentication 的「登入方式」啟用匿名登入及 Google，Google 登入需設定專案支援電子郵件。於 Authentication 的「設定 → 授權網域」加入實際 Hosting 網域與使用的自訂網域。

房主在首頁按「Google 登入房主」，完成登入後畫面會顯示帳號與 UID。第一次尚未獲准時，將此 UID 提供給專案管理者。管理者在 Realtime Database 主控台新增 `approvedHosts/<UID>`，值設為布林值 `true`，再請房主重新整理首頁。開房規則同時檢查 Google 登入提供者與這份 UID 名單。移除核准值後，該帳號無法建立新房間，既有房間仍由原房主持有。

這份核准名單由專案管理者在主控台維護。資料庫規則拒絕所有應用程式客戶端修改名單。`.env` 中的前端變數會隨網頁發布，UID 核准以 Firebase 資料庫及規則為準。

玩家仍可掃 QR Code，以匿名身分輸入暱稱入房。房主登入只在首頁點按時啟動，玩家的入房與恢復棋盤流程沿用原本身分。房主返回原房間網址時，必須使用建立該房間的同一登入身分。

Google 彈出登入視窗若被瀏覽器封鎖，先允許本網站開啟彈出視窗，再重試。網頁只在房主要求登入時載入 Google 登入視窗所需的解析器。

本機測試以 Authentication Emulator 的 Google 模擬帳號及管理端資料種子建立核准名單，正式規則維持相同的 UID 檢查。測試用管理端權杖只可用於本機 Emulator。正式專案已完成 Google 登入實測：登入後畫面顯示帳號與 UID，並可依上述流程核准房主。

## 房主模板

答案模板與獎池模板保存在 Realtime Database 的 `hostTemplates/<UID>`，只有該房主帳號本人且列於 `approvedHosts` 時可讀寫。部署時需同時發布資料庫規則（`--only hosting,database`），只發布 Hosting 會讓模板讀寫遭拒。舊版存在瀏覽器的模板，會在該瀏覽器首次以核准帳號登入時搬到帳號。

## 連線恢復與流量

遊戲沿用 Firebase SDK 的連線恢復，頁面會顯示離線及恢復狀態。應用程式自行核對期限或重新初始化失敗時，從約一秒開始漸進等待，加入隨機間隔並以三十秒為等待上限。同一分頁重新整理會沿用 sessionStorage 中的冷卻時間。房主的叫號與結算仍只送一次，重新連線不會自動補送，也不會因此延長房間期限。

期限核對失敗時，畫面保持遮蔽並等待；已確認關房則停止監聽。權限或 App Check 驗證被拒時，顯示提示並停止自動重試，等待冷卻後可由使用者再試。這些瀏覽器端控制用於正常玩家的重連流量，Firebase 安全規則、核准房主與 App Check 持續處理伺服器端存取權限。

## 更新 README 截圖

介面改版後，執行下列指令會在 Firebase Emulator 上自動操作遊戲，重新拍攝 `docs/screenshots/` 的遊戲畫面。測試報告截圖 `test-report.png` 不在此指令範圍內。

```sh
npm run docs:screenshots
```
