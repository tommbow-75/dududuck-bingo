# 同樂賓果

![同樂賓果：小鴨和朋友一起玩賓果](docs/images/readme-banner.png)

**讓辦活動的人，把心力留給活動本身。**

用手機開房、掃 QR Code 入房、即時叫號與連線廣播。不用安裝、不用懂程式，一支手機就能主持一場完整的賓果。

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/invite-qr.png" width="200" alt="房主顯示 QR Code"><br><sub>房主：掃碼加入</sub></td>
    <td align="center"><img src="docs/screenshots/board-filling.png" width="200" alt="玩家排列棋盤"><br><sub>玩家：自己排棋盤</sub></td>
    <td align="center"><img src="docs/screenshots/line-broadcast.png" width="200" alt="連線廣播"><br><sub>全房：連線廣播</sub></td>
    <td align="center"><img src="docs/screenshots/final-results.png" width="200" alt="最終成績"><br><sub>結算：並列獲勝成績</sub></td>
  </tr>
</table>

> 以上畫面由自動測試產生，人名為測試資料。

---

## 專案介紹

### 對活動企劃的想像

我相信一個好的活動企劃，是企劃者把時間花在參加者身上：理解參加的人、設計一段體驗、營造現場的氣氛。

但現實中，企劃者卻面臨許多瑣碎問題：找合法且免費的音樂、抽獎...等軟體資源。心力被工具耗掉，留給企劃的就少了。

現實案例：企劃者只是想在活動中玩多人賓果，也不想因此產生大量一次性垃圾（賓果卡），進而尋找線上賓果資源時發現，能自訂答案、掃碼即玩的選擇其實不多。

### 只是想玩賓果

考慮到活動特性（對應賓果答案）、環保（賓果卡產生一次性垃圾）、參加者年齡（有些參加者不熟 3C 產品）、成本、抽獎機制。

決定設計出：客製化答案、線上、簡單開局（掃 QR Code、輸入暱稱就能玩，還能一鍵填格）、輕量部署、內建獎品抽獎機制。

#### 我的角色與開發方式

我負責**訪談需求、決策與驗收**，實作由 AI 協力完成。

- **從真實需求出發。** 本專案應現實活動的實際需求而做。需求先寫成規格（`.scratch/*/spec.md`），再拆成工單（`.scratch/*/issues/`），每張工單以驗收測試固定結果，採規格驅動開發與 TDD。
- **人機協力，5 個開發日完成。** 以 Codex 為主，額度用盡時由 Claude 接手。規格、術語表與決策紀錄讓不同的 AI 接手時，能對齊同一份共識。
- **決策留紀錄。** 66 條設計決策記在 [決策樹](docs/decision-tree.md)，共用術語集中在 [GLOSSARY.md](GLOSSARY.md)。

### 現在，可以坐下好好的玩賓果了

**房主**
- 手機開房，顯示可重複使用的 QR Code
- 自訂答案清單、4×4 或 5×5 棋盤、勝利門檻、取名次名額
- 隨機叫號或手動挑選叫號
- 答案模板與獎池模板，跟著 Google 登入的房主帳號保存
- 局末獎池抽獎，可接續多局

**玩家**
- 掃碼後只輸入暱稱即可入房
- 手動排格，或「一鍵填格」
- 答案被叫出時自動標記，完成的連線會畫出
- 重新整理或換回原手機，能恢復暱稱與棋盤

**全房同步**
- 連線廣播：同一次叫號的新增連線合併成一則跑馬燈
- 並列獲勝、取名次、依連線數排序的成績表
- 旁觀者可即時看叫號與成績

>**同樂賓果是這個想像的一小步，因此把它公開出來，讓遇到同樣問題的人有東西可用。**

### 想用在自己的活動

玩家只需要手機瀏覽器。主辦方第一次使用前，**需有人協助部署**（建立 Firebase 專案、上傳網站、核准房主帳號），步驟見 [部署與維運](docs/deployment.md)。

---

## 技術說明

### 技術選型與架構

```mermaid
flowchart LR
    Host["房主手機"] --> Hosting["Firebase Hosting<br/>靜態網頁"]
    Player["玩家手機"] --> Hosting
    Hosting --> Auth["Firebase Auth<br/>匿名 / Google"]
    Hosting --> AppCheck["App Check<br/>reCAPTCHA Enterprise"]
    Hosting --> RTDB["Realtime Database<br/>房間狀態 + 安全規則"]
```

| 項目 | 選擇 | 理由 |
|---|---|---|
| 前端 | Vite + 原生 JavaScript（ES modules） | 規模小，不引入框架；執行期相依只有 `firebase` 與 `qrcode` |
| 即時同步 | Firebase Realtime Database | 玩家與房主即時看到相同叫號與成績 |
| 身分 | 玩家匿名登入、房主 Google 登入 | 玩家零門檻入房，房主帳號跟著模板與房間 |
| 後端邏輯 | 不使用 Cloud Functions | 遊戲規則由資料庫安全規則驗證，部署與維運更單純，見決策 D1 |
| 防濫用 | 房主 UID 核准名單 + App Check | 只有核准房主能開房；App Check 用來驗證請求來源 |

**把規則放在資料庫。** [`database.rules.json`](database.rules.json)（約 470 行）驗證寫入的合法性，例如：完整棋盤只允許本人在開放填格階段寫入、連線廣播的累計條數必須與該次計分相符。這些規則都有對應的 E2E 測試。

### 品質驗證

123 個 Playwright 端對端測試（26 個測試檔），在 Firebase Emulator 上用多個獨立的手機瀏覽器工作階段，驗證房主、玩家與旁觀者的即時互動。測試名稱直接寫成規格語句，例如：

- 同次叫號讓兩人連成一條時，全房收到同一則連線廣播
- 取 20 名時末輪 3 人並列第 20 名，22 人全部入榜
- 提交前失敗不公布人選；提交成功但回應遺失後恢復已保存的唯一結果

完整測試在本機約 3 分鐘跑完，全數通過：

<img src="docs/screenshots/test-report.png" width="720" alt="Playwright 測試報告：123 項通過，0 項失敗">

### 快速開始

需要 Node.js、Java 21（Firebase Emulator 使用）。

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

### 部署

```sh
npm run build
npx firebase deploy --only hosting,database --project YOUR_PROJECT_ID
```

App Check、房主帳號核准、模板儲存與連線恢復的設定，見 [部署與維運](docs/deployment.md)。

### 目前狀態與限制

- 正式專案已完成 Google 登入實測，登入後取得房主 UID；App Check 已接入並經多次真實手機試玩。強制檢查的啟用狀態以 Firebase 主控台為準。
- 房主需由專案管理者在資料庫核准 UID 後才能開房，這是刻意的設計，用來控制誰能建立房間。
- 目前以手機瀏覽器為主要目標，E2E 測試以 Pixel 7 的視窗與使用者代理驗證。

### 文件索引

| 文件 | 內容 |
|---|---|
| [GLOSSARY.md](GLOSSARY.md) | 專案共用術語 |
| [docs/decision-tree.md](docs/decision-tree.md) | 66 條設計決策與理由 |
| [docs/deployment.md](docs/deployment.md) | 部署、App Check、房主核准 |
| [.scratch/](.scratch) | 各功能的規格與工單 |

---

## 授權

本專案採用 [MIT License](LICENSE)。
