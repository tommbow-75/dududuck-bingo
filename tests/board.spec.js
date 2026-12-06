import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer, expandSettings } from "./room-helpers.js";

test("玩家可依自己的順序排格，房主即時看到棋盤完成狀況", async ({ page, browser }) => {
  const player = await arrangeRoom(page, browser);
  try {
    const board = player.getByRole("region", { name: "我的棋盤" });
    await expect(board).toBeVisible();
    await expect(board.getByRole("button", { name: /^第 \d+ 格/ })).toHaveCount(16);
    await expect(page.getByRole("region", { name: "我的棋盤" })).toBeHidden();

    await placeAnswer(player, 3, "答案 1");
    await player.getByRole("button", { name: "第 1 格：空白" }).click();
    await expect(player.getByRole("option", { name: "答案 1", exact: true })).toBeDisabled();

    const rest = [4, 1, 5, 2, ...Array.from({ length: 11 }, (_, index) => index + 6)];
    for (const [index, position] of rest.entries()) {
      await placeAnswer(player, position, `答案 ${index + 2}`);
    }
    await expect(page.getByRole("list", { name: "入房名單" }))
      .toContainText("阿寶 已填滿");
  } finally {
    await player.close();
  }
});

test("取消尺寸切換會保留棋盤，確認後清空並調整門檻", async ({ page, browser }) => {
  const player = await arrangeRoom(page, browser, { boardSize: 5, winningLines: 12 });
  try {
    await placeAnswer(player, 25, "答案 1");
    const resize = page.getByRole("button", { name: "更換棋盤尺寸" });
    await resize.click();
    const dialog = page.getByRole("dialog", { name: "清空所有棋盤？" });
    await expect(dialog).toContainText("勝利門檻將調整為 10 條。");
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(player.getByRole("button", { name: "第 25 格：答案 1" })).toBeVisible();

    await resize.click();
    await dialog.getByRole("button", { name: "確認更換" }).click();
    const board = player.getByRole("region", { name: "我的棋盤" });
    await expect(board.getByRole("button", { name: /^第 \d+ 格：空白$/ })).toHaveCount(16);
    await expandSettings(player);
    await expect(player.getByText("勝利門檻 10 條")).toBeVisible();
    await expect(player.getByRole("list", { name: "已確定的答案清單" }).getByRole("listitem"))
      .toHaveCount(25);
  } finally {
    await player.close();
  }
});

test("同一玩家在兩個分頁填不同格時保留兩次變更", async ({ page, browser }) => {
  const playerContext = await browser.newContext(devices["Pixel 7"]);
  let sendSecondTabWrite;
  try {
    const player = await arrangeRoom(page, browser, { playerContext });
    const secondTab = await playerContext.newPage();
    // 延後送出第二個分頁的寫入，讓它比用來編輯的棋盤快照更晚抵達。
    await secondTab.routeWebSocket(/127\.0\.0\.1:9000/, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        if (!sendSecondTabWrite && typeof message === "string"
          && message.includes("/boards/") && message.includes('"a":"p"')) {
          sendSecondTabWrite = () => server.send(message);
        } else {
          server.send(message);
        }
      });
    });
    await secondTab.goto(player.url());
    await secondTab.getByRole("button", { name: "第 2 格：空白" }).click();

    await secondTab.getByLabel("選擇答案", { exact: true }).selectOption({ label: "答案 2" });
    await expect.poll(() => typeof sendSecondTabWrite).toBe("function");
    await placeAnswer(player, 1, "答案 1");
    sendSecondTabWrite();
    await expect(player.getByRole("button", { name: "第 2 格：答案 2" })).toBeVisible();
    await expect(player.getByRole("button", { name: "第 1 格：答案 1" })).toBeVisible();
  } finally {
    await playerContext.close();
  }
});

test("答案清單不足時無法換成較大的棋盤", async ({ page, browser }) => {
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  try {
    await placeAnswer(player, 1, "答案 1");
    await page.getByRole("button", { name: "更換棋盤尺寸" }).click();
    await expect(page.getByText("更換為 5×5 至少需要 25 個不同答案。")).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(player.getByRole("button", { name: "第 1 格：答案 1" })).toBeVisible();
  } finally {
    await player.close();
  }
});
