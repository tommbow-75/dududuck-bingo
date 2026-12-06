import { devices, expect, test } from "@playwright/test";
import { fillAnswers, openRoom, expandSettings } from "./room-helpers.js";

test("初次連線未完成時，重新整理沿用瀏覽器的重試冷卻", async ({ page }) => {
  test.setTimeout(60_000);
  const attempts = [];
  await page.route("**/accounts:signUp?**", (route) => { attempts.push(Date.now()); });
  await page.goto("/");
  await expect.poll(() => attempts.length).toBe(1);
  await page.reload();
  await expect(page.getByText("正在等待重新連線，請保持此頁。", { exact: true })).toBeVisible();
  await expect.poll(() => attempts.length, { timeout: 5_000 }).toBe(2);
  expect(attempts[1] - attempts[0]).toBeGreaterThanOrEqual(650);
  const reloadedAt = Date.now();
  await page.reload();
  await expect.poll(() => attempts.length, { timeout: 35_000 }).toBe(3);
  expect(attempts[2] - reloadedAt).toBeGreaterThanOrEqual(1_200);
});

const idleLimit = 3 * 60 * 60 * 1000;
function adminRoom(request, url) {
  const roomId = new URL(url).searchParams.get("room");
  const options = { headers: { Authorization: "Bearer owner" }, params: { ns: "demo-dududuck-bingo-default-rtdb" } };
  return { patch: (data) => request.patch(`http://127.0.0.1:9000/rooms/${roomId}.json`, { ...options, data }) };
}

test("驗證拒絕後的頁面事件不會取消人工重試冷卻", async ({ page, browser, request }) => {
  test.setTimeout(60_000);
  const link = await openRoom(page);
  const url = await link.getAttribute("href");
  await fillAnswers(page,
    Array.from({ length: 16 }, (_, index) => `答案 ${index + 1}`).join("\n"),
  );
  await page.getByRole("button", { name: "儲存設定" }).click();
  const viewer = await browser.newPage(devices["Pixel 7"]);
  let delivered = false;
  let oldActivity;
  let deny = true;
  try {
    await viewer.clock.install();
    await viewer.route((url) => new URL(url).pathname.endsWith("/hostUid.json"), (route) => {
      if (deny) return route.fulfill({ status: 401, json: { error: "Invalid App Check token" }, headers: { "Access-Control-Allow-Origin": "*" } });
      return route.continue();
    });
    await viewer.routeWebSocket(/^ws:\/\/127\.0\.0\.1:9000\//, (route) => {
      const remote = route.connectToServer();
      remote.onMessage((message) => {
        if (delivered) return;
        route.send(message);
        if (typeof message === "string" && oldActivity && message.includes(String(oldActivity))) delivered = true;
      });
    });
    await viewer.goto(url);
    await viewer.getByLabel("暱稱").fill("重試玩家");
    await viewer.getByRole("button", { name: "加入房間" }).click();
    await expandSettings(viewer);
    await expect(viewer.getByText("房主正在準備遊戲。", { exact: true })).toBeVisible();
    oldActivity = Date.now() - idleLimit + 3_000;
    await adminRoom(request, url).patch({ "setup/hostActivity": oldActivity });
    await expect.poll(() => delivered).toBe(true);
    await page.getByRole("button", { name: "開放填格" }).click();
    await viewer.clock.fastForward(5_000);
    await expect(viewer.getByText("驗證未通過，請確認權限後重新進房。", { exact: true })).toBeVisible();
    await viewer.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
    });
    await viewer.clock.fastForward(31_000);
    const retry = viewer.getByRole("button", { name: "再試一次", exact: true });
    await expect(retry).toBeEnabled();
    deny = false;
    await retry.click();
    await expect(viewer.getByRole("heading", { name: "同樂賓果" })).toBeVisible();
  } finally {
    await viewer.context().close();
  }
});
test("期限核對失敗會顯示重試冷卻並以退避間隔接續", async ({ page, browser, request }) => {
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
    await expect(viewer.getByRole("button", { name: "再試一次", exact: true })).toBeDisabled();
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
