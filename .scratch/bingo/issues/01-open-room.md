# 01: 手機開房與掃碼入房

**What to build:** 讓房主用手機開房並顯示 QR Code，玩家用另一個瀏覽器掃碼後加入同一個房間。

**Blocked by:** 無，可立即開始。

**Status:** ready-for-agent

- [ ] 手機網頁可由 Firebase Hosting 提供，且 Firebase Emulator 能驗證匿名登入及跨瀏覽器同步。
- [ ] 房主建立房間後會看到可用的 QR Code，玩家進入該網址只需填寫暱稱。
- [ ] 同房暱稱重複時提示更換，包括同時提交相同暱稱的情況。
- [ ] 入房名單同步，未取得房主權限的身分不能執行房主操作。
