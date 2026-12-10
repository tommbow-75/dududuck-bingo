// 在 Firebase Emulator 上執行截圖測試，輸出到 docs/screenshots。
import { spawnSync } from "node:child_process";

const command = [
  "npx firebase emulators:exec --project demo-dududuck-bingo --only auth,database",
  '"npx playwright test tests/readme-screenshots.spec.js"',
].join(" ");

const result = spawnSync(command, {
  shell: true,
  stdio: "inherit",
  env: { ...process.env, CAPTURE_SCREENSHOTS: "1" },
});
process.exit(result.status ?? 1);
