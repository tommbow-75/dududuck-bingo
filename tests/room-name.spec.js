import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer, signInHost } from "./room-helpers.js";
import { createArrangingRoom, signIn } from "./firebase-helpers.js";

test("開房可命名，房主改名後全房頂部同步並在重新整理後保留", async ({ page, browser }) => {
  await page.goto("/");
  await signInHost(page);
  await page.getByLabel("房間名稱", { exact: true }).fill("週末同樂會");
  await page.getByRole("button", { name: "建立房間", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("週末同樂會");

  const guest = await browser.newPage(devices["Pixel 7"]);
  try {
    await guest.goto(await page.getByRole("link", { name: "房間加入網址" }).getAttribute("href"));
    await guest.getByLabel("暱稱").fill("小晴");
    await guest.getByRole("button", { name: "加入房間" }).click();
    await expect(guest.getByRole("heading", { level: 1 })).toHaveText("週末同樂會");
    await expect(guest.getByLabel("房間名稱", { exact: true })).toHaveCount(0);

    await page.getByLabel("房間名稱", { exact: true }).fill("加碼同樂會");
    await page.getByRole("button", { name: "儲存房間名稱", exact: true }).click();
    for (const viewer of [page, guest]) {
      await expect(viewer.getByRole("heading", { level: 1 })).toHaveText("加碼同樂會");
    }
    await page.reload();
    await guest.reload();
    for (const viewer of [page, guest]) {
      await expect(viewer.getByRole("heading", { level: 1 })).toHaveText("加碼同樂會");
    }
  } finally {
    await guest.close();
  }
});

test("房間名稱沿用房間權限與期限，舊房間可補上名稱", async ({ request }) => {
  const { host, player, roomUrl, options } = await createArrangingRoom(request);
  const outsider = await signIn(request);
  const read = (session) => request.get(`${roomUrl}/name.json`, options(session));
  const rename = (session, name) => request.patch(`${roomUrl}.json`, options(session, { name }));

  expect(await (await read(player)).json()).toBeNull();
  expect((await read(outsider)).status()).toBe(401);
  expect((await rename(player, "玩家偷改名稱")).status()).toBe(401);
  expect((await rename(outsider, "外人偷改名稱")).status()).toBe(401);
  expect((await rename(host, "尾牙 #1")).ok()).toBeTruthy();
  expect(await (await read(player)).json()).toBe("尾牙 #1");
  expect((await rename(host, "字".repeat(30))).ok()).toBeTruthy();
  expect((await rename(host, "字".repeat(31))).status()).toBe(401);
  expect((await rename(host, "尾牙 #1")).ok()).toBeTruthy();
  expect((await rename(host, "")).status()).toBe(401);
  expect((await rename(host, { text: "不是字串" })).status()).toBe(401);
  expect((await rename(host, null)).status()).toBe(401);
  expect(await (await read(player)).json()).toBe("尾牙 #1");

  expect((await request.patch(`${roomUrl}.json`, {
    params: { ns: "demo-dududuck-bingo-default-rtdb" },
    headers: { Authorization: "Bearer owner" },
    data: { createdAt: Date.now() - 3 * 60 * 60 * 1000 - 1000 },
  })).ok()).toBeTruthy();
  expect((await read(player)).status()).toBe(401);
  expect((await rename(host, "過期後改名")).status()).toBe(401);
});

test("未填名稱使用預設，遊戲中改名向旁觀者同步，同房下一局沿用", async ({ page, browser }) => {
  test.setTimeout(75_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  const spectator = await browser.newPage(devices["Pixel 7"]);
  try {
    for (const viewer of [page, player]) {
      await expect(viewer.getByRole("heading", { level: 1 })).toHaveText("同樂賓果");
    }
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await spectator.goto(player.url());
    await spectator.getByLabel("暱稱").fill("小雨");
    await spectator.getByRole("button", { name: "加入房間" }).click();
    await expect(spectator.getByText("你正在旁觀本局。", { exact: true })).toBeVisible();
    await expect(spectator.getByLabel("房間名稱", { exact: true })).toHaveCount(0);

    await page.getByLabel("房間名稱", { exact: true }).fill("午場同樂會");
    await page.getByRole("button", { name: "儲存房間名稱", exact: true }).click();
    for (const viewer of [page, player, spectator]) {
      await expect(viewer.getByRole("heading", { level: 1 })).toHaveText("午場同樂會");
    }
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    await page.getByRole("button", { name: "準備下一局", exact: true }).click();
    await expect(page.getByRole("button", { name: "開放填格", exact: true })).toBeVisible();
    for (const viewer of [page, player, spectator]) {
      await expect(viewer.getByRole("heading", { level: 1 })).toHaveText("午場同樂會");
    }
    await page.getByLabel("房間名稱", { exact: true }).fill("   ");
    await page.getByRole("button", { name: "儲存房間名稱", exact: true }).click();
    for (const viewer of [page, player, spectator]) {
      await expect(viewer.getByRole("heading", { level: 1 })).toHaveText("同樂賓果");
    }
  } finally {
    await Promise.all([player.close(), spectator.close()]);
  }
});

test("沒有名稱的舊房間在玩家畫面顯示預設名稱", async ({ page, request }) => {
  const { roomUrl } = await createArrangingRoom(request);
  await page.goto(`/?room=${roomUrl.split("/").at(-1)}`);
  await page.getByLabel("暱稱").fill("小晴");
  await page.getByRole("button", { name: "加入房間" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("同樂賓果");
});

test("開房與房內的房間名稱輸入框限制長度", async ({ page }) => {
  await page.goto("/");
  await signInHost(page);
  const homeInput = page.getByLabel("房間名稱", { exact: true });
  await expect(homeInput).toHaveAttribute("maxlength", "30");
  await homeInput.fill("字".repeat(40));
  expect(await homeInput.inputValue()).toBe("字".repeat(30));
  await page.getByRole("button", { name: "建立房間", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("字".repeat(30));

  const roomInput = page.getByLabel("房間名稱", { exact: true });
  await expect(roomInput).toHaveAttribute("maxlength", "30");
  await roomInput.fill("字".repeat(40));
  expect(await roomInput.inputValue()).toBe("字".repeat(30));
});
