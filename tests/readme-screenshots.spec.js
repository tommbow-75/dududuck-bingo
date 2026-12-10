import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";

// 產生 README 使用的截圖。只在 CAPTURE_SCREENSHOTS=1 時執行（見 scripts/capture-screenshots.mjs），
// 一般 npm test 會略過，避免每次測試都改寫 docs/screenshots。
test.skip(!process.env.CAPTURE_SCREENSHOTS, "僅在產生文件截圖時執行");

const outDir = "docs/screenshots";

async function joinRoom(browser, url, nickname) {
  const page = await browser.newPage(devices["Pixel 7"]);
  await page.goto(url);
  await page.getByLabel("暱稱").fill(nickname);
  await page.getByRole("button", { name: "加入房間" }).click();
  return page;
}

async function fillBoard(page, order) {
  for (const [position, answer] of order.entries()) {
    await placeAnswer(page, position + 1, `答案 ${answer}`);
  }
}

test("產生 README 截圖：邀請、填格、連線廣播、連線標記、最終成績", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const first = await arrangeRoom(page, browser, { answerCount: 17 });
  const url = await page.getByRole("link", { name: "房間加入網址" }).getAttribute("href");
  const second = await joinRoom(browser, url, "小晴");
  const third = await joinRoom(browser, url, "小夏");

  try {
    // 1. 房主畫面：QR Code 與加入網址。
    const invite = page.locator('section[aria-label="邀請玩家"]');
    await expect(invite).toBeVisible();
    await expect(invite.locator("canvas, img, svg").first()).toBeVisible();
    await invite.screenshot({ path: `${outDir}/invite-qr.png` });

    await page.getByRole("combobox", { name: "叫號模式", exact: true }).selectOption("manual");

    // 2. 玩家填到一半的棋盤。
    const firstOrder = [7, 1, 2, 3, 4, 8, 9, 10, 5, 11, 12, 13, 6, 14, 15, 16];
    await fillBoard(first, firstOrder.slice(0, 8));
    await first.locator('section[aria-label="我的棋盤"]').screenshot({ path: `${outDir}/board-filling.png` });
    const rest = async () => {
      for (const [index, answer] of firstOrder.slice(8).entries()) {
        await placeAnswer(first, index + 9, `答案 ${answer}`);
      }
    };
    await Promise.all([
      rest(),
      fillBoard(second, [1, 2, 3, 7, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
      fillBoard(third, [1, 2, 3, 8, 4, 5, 6, 9, 7, 10, 11, 12, 13, 14, 15, 17]),
    ]);
    await expect(page.getByText("所有玩家都已填滿棋盤。")).toBeVisible();
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();

    const finish = page.getByRole("button", { name: "結束遊戲", exact: true });
    await expect(finish).toBeEnabled();
    const pick = page.getByRole("combobox", { name: "選擇要叫出的答案" });
    const publish = page.getByRole("button", { name: "公布答案" });
    for (let index = 1; index <= 7; index += 1) {
      await pick.selectOption({ label: `答案 ${index}` });
      await publish.click();
      await expect(first.getByText(`目前叫號：答案 ${index}`, { exact: true })).toBeVisible();
    }

    // 3. 連線廣播跑馬燈與連線標記。
    await expect(first.getByRole("status", { name: "連線廣播" }))
      .toContainText("阿寶完成第 2 條連線（本次新增 2 條）");
    // 跑馬燈會滾動，截圖時改用減少動態效果，讓整則文字靜止顯示。
    await first.emulateMedia({ reducedMotion: "reduce" });
    await expect(first.getByRole("status", { name: "連線廣播" })).toBeVisible();
    await first.locator('section[aria-label="遊戲進度"]').screenshot({ path: `${outDir}/line-broadcast.png` });
    await first.emulateMedia({ reducedMotion: "no-preference" });
    await first.locator('section[aria-label="我的棋盤"]').screenshot({ path: `${outDir}/board-completed.png` });

    // 4. 結束後的最終成績。
    await pick.selectOption({ label: "答案 8" });
    await publish.click();
    await expect(third.getByRole("status", { name: "連線廣播" }))
      .toContainText("小夏完成第 1 條連線（本次新增 1 條）", { timeout: 14_000 });
    await finish.click();
    const spectator = await joinRoom(browser, url, "小花");
    try {
      await expect(spectator.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
      await expect(spectator.getByRole("table", { name: "最終成績" })).toBeVisible();
      await spectator.emulateMedia({ reducedMotion: "reduce" });
      await spectator.locator('section[aria-label="遊戲進度"]').screenshot({ path: `${outDir}/final-results.png` });
    } finally {
      await spectator.close();
    }
  } finally {
    await Promise.all([first.close(), second.close(), third.close()]);
  }
});
