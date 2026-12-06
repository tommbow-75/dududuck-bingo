import { expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";
import { createArrangingRoom } from "./firebase-helpers.js";

test("保留本局計分與成績，但不再建立跨局紀錄或提供 CSV 與下載提醒", async ({ page, browser, request }) => {
  test.setTimeout(60_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  try {
    for (let position = 1; position <= 16; position += 1) await placeAnswer(player, position, `答案 ${position}`);
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.evaluate(() => { Math.random = () => 0; });
    for (let answer = 1; answer <= 4; answer += 1) {
      await page.getByRole("button", { name: "下一個", exact: true }).click();
      await expect(player.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
    }
    await expect(player.getByRole("status", { name: "連線廣播" })).toContainText("阿寶完成第 1 條連線（本次新增 1 條）");
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    await expect(player.getByRole("table", { name: "最終成績" })).toContainText("阿寶");
    for (const tab of [page, player]) {
      await expect(tab.getByRole("table", { name: "跨局連線紀錄" })).toHaveCount(0);
      await expect(tab.getByRole("button", { name: "下載 CSV", exact: true })).toHaveCount(0);
    }
    const id = new URL(page.url()).searchParams.get("room");
    const records = await request.get(`http://127.0.0.1:9000/rooms/${id}/lineRecords.json`, {
      headers: { Authorization: "Bearer owner" }, params: { ns: "demo-dududuck-bingo-default-rtdb" },
    });
    expect(await records.json()).toBeNull();
    await page.getByRole("button", { name: "關閉房間", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "關閉房間", exact: true })).not.toContainText("下載");
    await page.getByRole("button", { name: "確認關房" }).click();
    await expect(page.getByRole("heading", { name: "房間已關閉" })).toBeVisible();
  } finally { await player.close(); }
});

test("跨局紀錄專用讀寫入口已關閉", async ({ request }) => {
  const { host, player, roomUrl, options } = await createArrangingRoom(request);
  for (const session of [host, player]) {
    expect((await request.get(`${roomUrl}/lineRecords.json`, options(session))).status()).toBe(401);
    expect((await request.put(`${roomUrl}/lineRecords/1/player/row-1.json`, options(session, { totalLines: 1 }))).status()).toBe(401);
  }
});
