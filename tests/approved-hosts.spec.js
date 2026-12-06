import { devices, expect, test } from "@playwright/test";
import { signIn, signInApprovedHost } from "./firebase-helpers.js";

test("只有已核准的 Google 身分可開房，核准名單不可由客戶端修改", async ({ page, request }) => {
  const anonymous = await signIn(request);
  const database = "http://127.0.0.1:9000";
  const params = { ns: "demo-dududuck-bingo-default-rtdb", auth: anonymous.idToken };
  const created = await request.put(`${database}/rooms/${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}.json`, {
    params, data: { hostUid: anonymous.localId, createdAt: { ".sv": "timestamp" } },
  });
  expect(created.status()).toBe(401);
  const approve = await request.put(`${database}/approvedHosts/${anonymous.localId}.json`, { params, data: true });
  expect(approve.status()).toBe(401);
  const google = await signInApprovedHost(request, false);
  const denied = await request.put(`${database}/rooms/${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}.json`, {
    params: { ...params, auth: google.idToken }, data: { hostUid: google.localId, createdAt: { ".sv": "timestamp" } },
  });
  expect(denied.status()).toBe(401);
  const approved = await signInApprovedHost(request);
  expect((await request.put(`${database}/approvedHosts/${approved.localId}.json`, {
    params: { ...params, auth: approved.idToken }, data: false,
  })).status()).toBe(401);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Google 登入房主" })).toBeVisible();
  await expect(page.getByRole("button", { name: "建立房間", exact: true })).toBeDisabled();
});

test("Google 未核准帳號無法開房，已核准房主可恢復原房間", async ({ page }) => {
  const { signInHost } = await import("./room-helpers.js");
  await page.goto("/");
  await signInHost(page, false);
  await expect(page.getByText("此帳號尚未獲准開房，請將 UID 提供給專案管理者。")).toBeVisible();
  await expect(page.getByRole("button", { name: "建立房間", exact: true })).toBeDisabled();
  await signInHost(page);
  await page.getByRole("button", { name: "建立房間", exact: true }).click();
  const link = page.getByRole("link", { name: "房間加入網址" });
  await expect(link).toBeVisible();
  await page.reload();
  await expect(page.getByText("房主", { exact: true })).toBeVisible();
  await expect(link).toBeVisible();
});

test("同瀏覽器另一分頁登入房主不會取代玩家身分", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const { arrangeRoom, placeAnswer, signInHost } = await import("./room-helpers.js");
  const playerContext = await browser.newContext(devices["Pixel 7"]);
  const player = await arrangeRoom(page, browser, { playerContext });
  const hostTab = await player.context().newPage();
  try {
    await placeAnswer(player, 1, "答案 3");
    await hostTab.goto("/");
    await signInHost(hostTab);
    await player.reload();
    await expect(player.locator(".room-role")).toHaveText("阿寶");
    await expect(player.getByRole("button", { name: "第 1 格：答案 3", exact: true })).toBeVisible();
    await placeAnswer(player, 2, "答案 4");
  } finally {
    await hostTab.close();
    await playerContext.close();
  }
});
