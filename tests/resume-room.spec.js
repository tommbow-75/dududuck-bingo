import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";

async function startRoom(page, browser) {
  const player = await arrangeRoom(page, browser, { answerCount: 17 });
  await page.getByRole("combobox", { name: "叫號模式", exact: true }).selectOption("manual");
  for (let position = 1; position <= 16; position += 1) {
    await placeAnswer(player, position, `答案 ${position}`);
  }
  await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
  await expect(player.getByText("你正在參賽。")).toBeVisible();
  return player;
}

async function selectAnswer(page, answer) {
  await page.getByLabel("選擇要叫出的答案").selectOption({ label: `答案 ${answer}` });
}

async function callAnswer(page, viewer, answer) {
  await selectAnswer(page, answer);
  await page.getByRole("button", { name: "公布答案" }).click();
  await expect(viewer.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
}

test("同一瀏覽器可恢復已入房的棋盤，另一身分只能旁觀", async ({ page, browser }) => {
  test.setTimeout(65_000);
  const player = await startRoom(page, browser);
  const url = player.url();
  const playerContext = player.context();
  const newcomer = await browser.newPage(devices["Pixel 7"]);

  try {
    await callAnswer(page, player, 1);
    await player.reload();
    await expect(player.getByText("你正在參賽。")).toBeVisible();
    await expect(player.getByRole("button", { name: "第 1 格：答案 1（已標記）" })).toBeVisible();
    await expect(player.getByText("阿寶", { exact: true })).not.toHaveCount(0);

    await newcomer.goto(url);
    await newcomer.getByLabel("暱稱").fill("小晴");
    await newcomer.getByRole("button", { name: "加入房間" }).click();
    await expect(newcomer.getByText("你正在旁觀本局。")).toBeVisible();
    await expect(newcomer.getByRole("button", { name: "公布答案" })).toBeHidden();
    await expect(newcomer.getByText("目前叫號：答案 1", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([playerContext.close(), newcomer.context().close()]);
  }
});

test("房主離線時不能叫號，原房主回房後從最後叫號接續", async ({ page, browser }) => {
  test.setTimeout(75_000);
  const player = await startRoom(page, browser);
  const url = page.url();
  const hostContext = page.context();
  const paused = player.getByText("房主已離線，叫號暫停。", { exact: true });

  try {
    for (let answer = 1; answer <= 4; answer += 1) {
      await callAnswer(page, player, answer);
    }
    await expect(player.getByRole("status", { name: "連線廣播" })).toHaveText("阿寶完成第 1 條連線（本次新增 1 條）");
    await expect(player.getByText("阿寶獲勝。", { exact: true })).toBeVisible();

    await selectAnswer(page, 5);
    await hostContext.setOffline(true);
    const publish = page.getByRole("button", { name: "公布答案" });
    await expect(publish).toBeDisabled();
    await page.locator(".manual-call").dispatchEvent("submit");
    await hostContext.setOffline(false);
    await expect(publish).toBeEnabled();
    await expect(player.getByText("目前叫號：答案 4", { exact: true })).toBeVisible();

    await page.close();
    await expect(paused).toBeVisible({ timeout: 20_000 });
    await expect(player.getByRole("button", { name: "公布答案" })).toBeHidden();
    await expect(player.getByText("阿寶獲勝。", { exact: true })).toBeVisible();

    const reopened = await hostContext.newPage();
    await reopened.goto(url);
    await expect(paused).toBeHidden({ timeout: 20_000 });
    await expect(reopened.getByText("目前叫號：答案 4", { exact: true })).toBeVisible();
    await expect(reopened.getByRole("status", { name: "連線廣播" })).toHaveText("阿寶完成第 1 條連線（本次新增 1 條）");
    await callAnswer(reopened, player, 5);
    await expect(player.getByText("阿寶獲勝。", { exact: true })).toHaveCount(1);
    await reopened.getByRole("button", { name: "結束遊戲" }).click();
    await expect(player.getByRole("row", { name: "1 阿寶 1 獲勝" })).toBeVisible();
  } finally {
    await hostContext.setOffline(false);
    await player.context().close();
  }
});
