import { devices, expect, test } from "@playwright/test";
import { fillAnswers, openRoom, expandSettings } from "./room-helpers.js";
import { signIn } from "./firebase-helpers.js";

async function addPlayer(request, roomId, nickname, order) {
  const { idToken, localId } = await signIn(request);
  const target = `http://127.0.0.1:9000/rooms/${roomId}`;
  const params = { ns: "demo-dududuck-bingo-default-rtdb", auth: idToken };
  const joined = await request.patch(`${target}.json`, {
    params,
    data: {
      [`members/${localId}`]: { nickname, joinedAt: { ".sv": "timestamp" } },
      [`nicknameClaims/${nickname}`]: localId,
    },
  });
  expect(joined.ok()).toBeTruthy();

  const cells = Object.fromEntries(order.map((answer, position) => [String(position), String(answer)]));
  const answerCells = Object.fromEntries(order.map((answer, position) => [String(answer), String(position)]));
  const board = await request.put(`${target}/boards/${localId}.json`, {
    params, data: { revision: 0, cells, answerCells },
  });
  expect(board.ok()).toBeTruthy();
}

async function openQuotaRoom(page, quota) {
  const roomLink = await openRoom(page);
  await page.getByRole("checkbox", { name: "啟用取名次" }).check({ timeout: 5000 });
  await page.getByRole("spinbutton", { name: "取名人數" }).fill(String(quota));
  await page.getByRole("combobox", { name: "叫號模式", exact: true }).selectOption("manual");
  await fillAnswers(page,
    Array.from({ length: 16 }, (_, index) => `答案 ${index + 1}`).join("\n"),
  );
  await page.getByRole("button", { name: "開放填格" }).click();
  return new URL(await roomLink.getAttribute("href")).searchParams.get("room");
}

test("取 20 名時末輪 3 人並列第 20 名，22 人全部入榜", async ({ page, browser, request }) => {
  test.setTimeout(75_000);
  const roomId = await openQuotaRoom(page, 20);
  const roomUrl = await page.getByRole("link", { name: "房間加入網址" }).getAttribute("href");

  const early = Array.from({ length: 16 }, (_, index) => index);
  const late = [0, 1, 2, 4, 3, ...early.slice(5)];
  await Promise.all([
    ...Array.from({ length: 19 }, (_, index) => addPlayer(request, roomId, `首批 ${index + 1}`, early)),
    ...Array.from({ length: 3 }, (_, index) => addPlayer(request, roomId, `末批 ${index + 1}`, late)),
  ]);

  const spectator = await browser.newPage(devices["Pixel 7"]);
  try {
    await spectator.goto(roomUrl);
    await spectator.getByLabel("暱稱").fill("觀眾");
    await spectator.getByRole("button", { name: "加入房間" }).click();
    await expandSettings(spectator);
    await expect(spectator.getByText("取 20 名", { exact: true })).toBeVisible();
    await expect(page.getByText("尚有 1 人未填滿。", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.getByRole("button", { name: "只讓已填完的人參賽" }).click();
    await expect(page.getByRole("checkbox", { name: "啟用取名次" })).toBeHidden();

    const answerChoice = page.getByRole("combobox", { name: "選擇要叫出的答案" });
    const publish = page.getByRole("button", { name: "公布答案" });
    for (let index = 1; index <= 5; index += 1) {
      await answerChoice.selectOption({ label: `答案 ${index}` });
      await publish.click();
      await expect(spectator.getByText(`目前叫號：答案 ${index}`, { exact: true })).toBeVisible();
      if (index === 4) {
        await expect(spectator.getByRole("heading", { name: "遊戲進行中" })).toBeVisible();
        await expect(spectator.getByText(/並列獲勝。/)).toContainText("首批 1");
      }
    }

    await expect(spectator.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
    await expect(spectator.getByRole("status", { name: "連線廣播" }))
      .toContainText("末批 3完成第 1 條連線（本次新增 1 條）", { timeout: 14_000 });
    const table = spectator.getByRole("table", { name: "最終成績" });
    await expect(table.getByRole("columnheader", { name: "達標名次" })).toBeVisible();
    await expect(table.locator("tbody tr")).toHaveCount(22);
    for (const number of [1, 2, 3]) {
      const row = table.getByRole("row").filter({ has: spectator.getByRole("cell", { name: `末批 ${number}`, exact: true }) });
      await expect(row.getByRole("cell")).toHaveText(["1", `末批 ${number}`, "1", "20", ""]);
    }
    const first = table.getByRole("row").filter({ has: spectator.getByRole("cell", { name: "首批 1", exact: true }) });
    await expect(first.getByRole("cell")).toHaveText(["1", "首批 1", "1", "1", "獲勝"]);
  } finally {
    await spectator.close();
  }
});

test("未取滿名額可手動結束，已達標的名次仍顯示", async ({ page, request }) => {
  const roomId = await openQuotaRoom(page, 2);
  await page.getByRole("spinbutton", { name: "取名人數（0 表示不取名次）" }).fill("3");
  await page.getByRole("button", { name: "儲存取名次設定" }).click();
  await expect(page.getByText("取 3 名", { exact: true })).toBeVisible();
  await addPlayer(request, roomId, "阿寶", Array.from({ length: 16 }, (_, index) => index));
  await expect(page.getByText("所有玩家都已填滿棋盤。")).toBeVisible();
  await page.getByRole("button", { name: "開始遊戲", exact: true }).click();

  const choice = page.getByRole("combobox", { name: "選擇要叫出的答案" });
  const publish = page.getByRole("button", { name: "公布答案" });
  for (let index = 1; index <= 4; index += 1) {
    await choice.selectOption({ label: `答案 ${index}` });
    await publish.click();
    await expect(page.getByText(`目前叫號：答案 ${index}`, { exact: true })).toBeVisible();
  }

  await expect(page.getByRole("heading", { name: "遊戲進行中" })).toBeVisible();
  await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
  await expect(page.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
  const table = page.getByRole("table", { name: "最終成績" });
  await expect(table.locator("tbody td")).toHaveText(["1", "阿寶", "1", "1", "獲勝"]);
});
