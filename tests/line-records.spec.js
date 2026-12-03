import { expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";
import { createArrangingRoom } from "./firebase-helpers.js";

test("逐線紀錄跨局保存，同次多線各一筆且重整不重複", async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  try {
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.evaluate(() => { Math.random = () => 0; });
    const next = page.getByRole("button", { name: "下一個", exact: true });
    for (let answer = 1; answer <= 16; answer += 1) {
      await next.click();
      await expect(player.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
    }
    const records = page.getByRole("table", { name: "跨局連線紀錄" });
    await expect(records.locator("tbody tr")).toHaveCount(10);
    await expect(records.locator("tbody tr").filter({ hasText: "答案 16" })).toHaveCount(3);
    await expect(player.getByRole("table", { name: "跨局連線紀錄" })).toHaveCount(0);
    await page.reload();
    await expect(records.locator("tbody tr")).toHaveCount(10);
    await page.getByRole("button", { name: "準備下一局", exact: true }).click();
    await expect(records.locator("tbody tr")).toHaveCount(10);
    await page.getByRole("button", { name: "開放填格" }).click();
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.evaluate(() => { Math.random = () => 0; });
    for (let answer = 1; answer <= 4; answer += 1) {
      await next.click();
      await expect(player.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
    }
    await expect(records.locator("tbody tr")).toHaveCount(11);
    await expect(records.locator("tbody tr").last().locator("td")).toContainText(["2", "阿寶", "4", "答案 4", "橫排 1", "1"]);
    const roomId = new URL(page.url()).searchParams.get("room");
    await page.getByRole("button", { name: "關閉房間", exact: true }).click();
    await page.getByRole("button", { name: "確認關房" }).click();
    await expect(page.getByRole("heading", { name: "房間已關閉" })).toBeVisible();
    const closed = await request.get(`http://127.0.0.1:9000/rooms/${roomId}.json`, {
      headers: { Authorization: "Bearer owner" },
      params: { ns: "demo-dududuck-bingo-default-rtdb" },
    });
    expect(await closed.json()).toEqual({ closed: true });
  } finally {
    await player.close();
  }
});

test("只有房主可讀取跨局紀錄，逐線紀錄必須跟叫號一併提交", async ({ request }) => {
  const { host, player, roomUrl, options } = await createArrangingRoom(request);
  expect((await request.get(`${roomUrl}/lineRecords.json`, options(host))).status()).toBe(200);
  expect((await request.get(`${roomUrl}/lineRecords.json`, options(player))).status()).toBe(401);
  const record = {
    playerUid: player.localId, nickname: "小夏", direction: "row", lineNumber: 1,
    lineId: "row-1", roundNumber: 1, revision: 0, sequence: 4,
    answerId: "3", answer: "答案 4", totalLines: 1, recordedAt: { ".sv": "timestamp" },
  };
  const endpoint = `${roomUrl}/lineRecords/1/${player.localId}/row-1.json`;
  expect((await request.put(endpoint, options(player, record))).status()).toBe(401);
  expect((await request.put(endpoint, options(host, record))).status()).toBe(401);
});
