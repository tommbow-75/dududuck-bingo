import { expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";

async function startManual(page, player, size) {
  await page.getByRole("combobox", { name: "叫號模式", exact: true }).selectOption("manual");
  for (let position = 1; position <= size * size; position += 1) {
    await placeAnswer(player, position, `答案 ${position}`);
  }
  await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
  await expect(player.getByText("你正在參賽。")).toBeVisible();
}

async function call(page, player, number) {
  await page.getByRole("combobox", { name: "選擇要叫出的答案" }).selectOption({ label: `答案 ${number}` });
  await page.getByRole("button", { name: "公布答案" }).click();
  await expect(player.getByText(`目前叫號：答案 ${number}`, { exact: true })).toBeVisible();
}

const lines = (player) => player.locator(".board-lines [data-line]");
const names = (player) => lines(player).evaluateAll((items) => items.map((item) => item.dataset.line).sort());

test("4x4 橫排、直排同時完成都畫出，未完成不畫，重載可恢復，下一局清除", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const player = await arrangeRoom(page, browser, { answerCount: 20, winningLines: 10 });
  try {
    await startManual(page, player, 4);
    for (const number of [2, 3, 4, 5, 9, 13]) await call(page, player, number);
    await expect(lines(player)).toHaveCount(0);

    await call(page, player, 1);
    await expect.poll(() => names(player)).toEqual(["column-1", "row-1"]);
    await expect(player.getByRole("button", { name: "第 1 格：答案 1（已標記）" })).toBeVisible();

    await player.reload();
    await expect.poll(() => names(player)).toEqual(["column-1", "row-1"]);

    await call(page, player, 6);
    await call(page, player, 11);
    await call(page, player, 16);
    await expect.poll(() => names(player)).toEqual(["column-1", "diagonal-1", "row-1"]);

    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    const next = page.getByRole("button", { name: "準備下一局", exact: true });
    await expect(next).toBeVisible({ timeout: 10_000 });
    await next.click();
    await expect(lines(player)).toHaveCount(0);
  } finally {
    await player.close();
  }
});

test("5x5 次對角線、直排、橫排分別完成後才畫出", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const player = await arrangeRoom(page, browser, { boardSize: 5, answerCount: 26, winningLines: 12 });
  try {
    await startManual(page, player, 5);
    for (const number of [5, 9, 13, 17]) await call(page, player, number);
    await expect(lines(player)).toHaveCount(0);
    await call(page, player, 21);
    await expect.poll(() => names(player)).toEqual(["diagonal-2"]);

    for (const number of [10, 15, 20, 25]) await call(page, player, number);
    await expect.poll(() => names(player)).toEqual(["column-5", "diagonal-2"]);

    for (const number of [22, 23, 24]) await call(page, player, number);
    await expect.poll(() => names(player)).toEqual(["column-5", "diagonal-2", "row-5"]);

    await player.locator(".board-grid").screenshot({ path: "test-results/completed-lines-5x5.png" });
  } finally {
    await player.close();
  }
});
