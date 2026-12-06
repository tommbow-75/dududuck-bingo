import { devices, expect, test } from "@playwright/test";
import { fillAnswers, arrangeRoom, openRoom, placeAnswer, expandSettings } from "./room-helpers.js";
import { createArrangingRoom, signInApprovedHost } from "./firebase-helpers.js";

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
  test.setTimeout(60_000);
  const otherUser = await signInApprovedHost(request);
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
    const roomId = new URL(url).searchParams.get("room");
    const room = `http://127.0.0.1:9000/rooms/${roomId}.json`;
    const reopened = await request.put(room, {
      params: { ns: "demo-dududuck-bingo-default-rtdb", auth: otherUser.idToken },
      data: { hostUid: otherUser.localId, createdAt: { ".sv": "timestamp" } },
    });
    expect(reopened.status()).toBe(401);
    expect(await (await stored.get()).json()).toEqual({ closed: true });
  } finally {
    await Promise.all([player.context().close(), visitor.context().close()]);
  }
});

test("本地期限已到時，暫時核對失敗會保持遮蔽並可恢復原房間", async ({ page, browser, request }) => {
  test.setTimeout(45_000);
  const link = await openRoom(page);
  const url = await link.getAttribute("href");
  await fillAnswers(page,
    Array.from({ length: 16 }, (_, index) => `答案 ${index + 1}`).join("\n"),
  );
  await page.getByRole("button", { name: "儲存設定" }).click();
  await expect(page.getByText("設定已儲存。", { exact: true })).toBeVisible();
  const stored = adminRoom(request, url);
  const viewer = await browser.newPage(devices["Pixel 7"]);

  try {
    let oldActivity;
    let delivered = false;
    const checks = [];
    const isActivityCheck = (url) => new URL(url).pathname.endsWith("/setup/hostActivity.json");
    await viewer.route(isActivityCheck, (route) => { checks.push(route); });
    await viewer.routeWebSocket(/^ws:\/\/127\.0\.0\.1:9000\//, (route) => {
      const remote = route.connectToServer();
      remote.onMessage((message) => {
        if (delivered) return;
        route.send(message);
        if (typeof message === "string" && oldActivity && message.includes(String(oldActivity))) {
          delivered = true;
        }
      });
    });
    await viewer.goto(url);
    await viewer.getByLabel("暱稱").fill("阿寶");
    await viewer.getByRole("button", { name: "加入房間" }).click();
    await expandSettings(viewer);
    await expect(viewer.getByText("房主正在準備遊戲。", { exact: true })).toBeVisible();

    oldActivity = Date.now() - idleLimit + 5_000;
    expect((await stored.patch({ "setup/hostActivity": oldActivity })).ok()).toBeTruthy();
    await expect.poll(() => delivered).toBe(true);
    await page.getByRole("button", { name: "開放填格" }).click();
    await expect(page.getByText("已開放填格。", { exact: true })).toBeVisible();

    await expect.poll(() => checks.length, { timeout: 9_000 }).toBe(1);
    await expect(viewer.getByRole("heading", { name: "同樂賓果" })).toBeHidden();
    await checks[0].fulfill({
      status: 503,
      headers: { "Access-Control-Allow-Origin": "*" },
      body: "暫時無法確認房間",
    });
    await expect.poll(() => checks.length, { timeout: 5_000 }).toBe(2);
    await expect(viewer.getByText("正在確認房間是否有效…", { exact: true })).toBeVisible();
    await expect(viewer.getByRole("heading", { name: "同樂賓果" })).toBeHidden();
    await expect(viewer.getByRole("heading", { name: "房間已關閉" })).toHaveCount(0);
    const result = viewer.waitForResponse((response) => isActivityCheck(response.url()));
    await checks[1].continue();
    const requested = await result;
    expect(requested.ok()).toBeTruthy();
    await expect(viewer.getByRole("heading", { name: "同樂賓果" })).toBeVisible();
    await expect(viewer.getByRole("heading", { name: "房間已關閉" })).toHaveCount(0);
  } finally {
    await viewer.context().close();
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
