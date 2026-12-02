import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";
import { createArrangingRoom } from "./firebase-helpers.js";

const idleLimit = 3 * 60 * 60 * 1000;

function adminRoom(request, url) {
  const roomId = new URL(url).searchParams.get("room");
  const endpoint = `http://127.0.0.1:9000/rooms/${roomId}`;
  const options = {
    headers: { Authorization: "Bearer owner" },
    params: { ns: "demo-dududuck-bingo-default-rtdb" },
  };
  return {
    get: () => request.get(`${endpoint}.json`, options),
    patch: (data) => request.patch(`${endpoint}.json`, { ...options, data }),
  };
}

test("房主手動關房後，房內玩家和掃描舊 QR Code 的人都看到房間已關閉", async ({ page, browser, request }) => {
  const player = await arrangeRoom(page, browser);
  const url = page.url();
  const stored = adminRoom(request, url);
  const visitor = await browser.newPage(devices["Pixel 7"]);

  try {
    await page.getByRole("button", { name: "關閉房間", exact: true }).click({ timeout: 5_000 });
    await page.getByRole("button", { name: "確認關房" }).click();
    for (const viewer of [page, player]) {
      await expect(viewer.getByRole("heading", { name: "房間已關閉" })).toBeVisible();
    }
    await visitor.goto(url);
    await expect(visitor.getByRole("heading", { name: "房間已關閉" })).toBeVisible();
    expect(await (await stored.get()).json()).toBeNull();
  } finally {
    await Promise.all([player.context().close(), visitor.context().close()]);
  }
});

test("房主閒置滿三小時後，既有成績畫面與舊 QR Code 都會失效", async ({ page, browser, request }) => {
  test.setTimeout(65_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  const url = page.url();
  const stored = adminRoom(request, url);
  const visitor = await browser.newPage(devices["Pixel 7"]);

  try {
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    await expect(player.getByRole("table", { name: "最終成績" })).toBeVisible();

    const settled = await (await stored.get()).json();
    expect(settled.setup.hostActivity).toBeGreaterThan(settled.createdAt);
    await page.reload();
    await expect(page.getByRole("button", { name: "關閉房間", exact: true })).toBeEnabled();
    expect((await (await stored.get()).json()).setup.hostActivity).toBe(settled.setup.hostActivity);

    const activity = Date.now() - idleLimit + 3_000;
    expect((await stored.patch({ "setup/hostActivity": activity })).ok()).toBeTruthy();
    await expect(player.getByRole("heading", { name: "房間已關閉" })).toBeVisible({ timeout: 10_000 });
    await expect(player.getByRole("table", { name: "最終成績" })).toHaveCount(0);
    await visitor.goto(url);
    await expect(visitor.getByRole("heading", { name: "房間已關閉" })).toBeVisible();
    expect((await (await stored.get()).json()).finish).toBeTruthy();
  } finally {
    await Promise.all([player.context().close(), visitor.context().close()]);
  }
});

test("伺服器時間達到三小時後，拒絕讀寫與房主續期", async ({ request }) => {
  const { host, player, roomUrl, options } = await createArrangingRoom(request);
  const roomId = roomUrl.split("/").at(-1);
  const stored = adminRoom(request, `http://localhost/?room=${roomId}`);
  expect((await stored.patch({ "setup/hostActivity": Date.now() - idleLimit })).ok()).toBeTruthy();

  expect((await request.get(`${roomUrl}/setup.json`, options(host))).status()).toBe(401);
  expect((await request.get(`${roomUrl}/answers.json`, options(player))).status()).toBe(401);
  expect((await request.put(`${roomUrl}/setup/hostActivity.json`, options(host, { ".sv": "timestamp" }))).status()).toBe(401);
});
