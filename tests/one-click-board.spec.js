import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";
import { createArrangingRoom, signIn } from "./firebase-helpers.js";

for (const [boardSize, cellCount] of [[4, 16], [5, 25]]) {
  test(`${boardSize}×${boardSize} 一鍵補滿保留手動答案，填滿後仍可手動修改`, async ({ page, browser }) => {
    const player = await arrangeRoom(page, browser, { boardSize, answerCount: 28 });
    try {
      await placeAnswer(player, 1, "答案 2");
      await placeAnswer(player, cellCount, "答案 1");
      const board = player.getByRole("region", { name: "我的棋盤" });
      const fill = board.getByRole("button", { name: "一鍵填格", exact: true });
      await fill.click();

      await expect(board.getByText(`已填 ${cellCount} / ${cellCount} 格`, { exact: true })).toBeVisible();
      await expect(player.getByRole("button", { name: "第 1 格：答案 2", exact: true })).toBeVisible();
      await expect(player.getByRole("button", { name: `第 ${cellCount} 格：答案 1`, exact: true })).toBeVisible();
      const cells = board.getByRole("button", { name: /^第 \d+ 格：/ });
      const saved = await cells.evaluateAll((buttons) => buttons.map((button) => button.textContent));
      expect(new Set(saved).size).toBe(cellCount);
      expect(saved.every((answer) => /^答案 (?:[1-9]|1\d|2[0-8])$/.test(answer))).toBeTruthy();
      await expect(fill).toBeDisabled();
      await expect(page.getByRole("list", { name: "入房名單" })).toContainText("阿寶 已填滿");

      await player.reload();
      await expect(cells).toHaveText(saved);
      await player.getByRole("button", { name: "第 1 格：答案 2", exact: true }).click();
      await player.getByLabel("選擇答案", { exact: true }).selectOption("");
      await expect(player.getByRole("button", { name: "第 1 格：空白", exact: true })).toBeVisible();
      await placeAnswer(player, 1, "答案 2");
      await expect(cells).toHaveText(saved);

      await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
      await expect(player.getByText("你正在參賽。", { exact: true })).toBeVisible();
      await expect(fill).toBeHidden();
      await expect(cells.first()).toBeDisabled();
    } finally {
      await player.close();
    }
  });
}

test("完整棋盤寫入只允許本人、目前版本及開放填格階段", async ({ request }) => {
  const { host, player, roomUrl, options, setBoard, start } = await createArrangingRoom(request);
  const cells = Object.fromEntries(Array.from({ length: 16 }, (_, index) => [String(index), String(index)]));
  const fullBoard = { revision: 0, cells, answerCells: cells };
  const write = (session, value = fullBoard) => request.put(
    `${roomUrl}/boards/${player.localId}.json`, options(session, value),
  );
  const stranger = await signIn(request);

  expect((await write(host)).status()).toBe(401);
  expect((await write(stranger)).status()).toBe(401);
  expect((await write(player, { ...fullBoard, revision: 1 })).status()).toBe(401);
  expect((await setBoard(16)).ok()).toBeTruthy();
  expect((await start()).ok()).toBeTruthy();
  expect((await write(player)).status()).toBe(401);
});

for (const change of ["手動填格", "更換棋盤尺寸"]) {
  test(`一鍵填格送出期間${change}，保留最新棋盤及版本`, async ({ page, browser }) => {
    const context = await browser.newContext(devices["Pixel 7"]);
    let sendFill;
    try {
      const player = await arrangeRoom(page, browser, { boardSize: 5, answerCount: 28, playerContext: context });
      const second = await context.newPage();
      await second.routeWebSocket(/127\.0\.0\.1:9000/, (socket) => {
        const server = socket.connectToServer();
        socket.onMessage((message) => {
          if (!sendFill && typeof message === "string"
            && message.includes("/boards/") && message.includes('"a":"p"')) {
            sendFill = () => server.send(message);
          } else {
            server.send(message);
          }
        });
      });
      await second.goto(player.url());
      await second.getByRole("button", { name: "一鍵填格", exact: true }).click();
      await expect.poll(() => typeof sendFill).toBe("function");

      if (change === "手動填格") {
        await placeAnswer(player, 1, "答案 1");
        sendFill();
        await expect(player.getByText("已填 25 / 25 格", { exact: true })).toBeVisible();
        await expect(player.getByRole("button", { name: "第 1 格：答案 1", exact: true })).toBeVisible();
        await expect(second.getByRole("button", { name: "第 1 格：答案 1", exact: true })).toBeVisible();
      } else {
        await page.getByRole("button", { name: "更換棋盤尺寸", exact: true }).click();
        await page.getByRole("dialog", { name: "清空所有棋盤？" })
          .getByRole("button", { name: "確認更換", exact: true }).click();
        await expect(player.getByRole("button", { name: /^第 \d+ 格：空白$/ })).toHaveCount(16);
        sendFill();
        await expect(second.locator(".player-board .feedback")).toContainText(/目前無法連線|棋盤已更新/);
        await expect(second.getByRole("button", { name: /^第 \d+ 格：空白$/ })).toHaveCount(16);
        await player.getByRole("button", { name: "一鍵填格", exact: true }).click();
        await expect(player.getByText("已填 16 / 16 格", { exact: true })).toBeVisible();
      }
    } finally {
      await context.close();
    }
  });
}

test("階段已不是填格時強行觸發一鍵填格，顯示提示且不改棋盤", async ({ page, browser }) => {
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  try {
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await expect(player.getByText("你正在參賽。", { exact: true })).toBeVisible();
    await player.evaluate(() => {
      const button = document.querySelector(".fill-board");
      button.hidden = false;
      button.disabled = false;
      button.click();
    });
    await expect(player.locator(".player-board .feedback")).toHaveText("目前不是填格階段，無法使用一鍵填格。");
    await expect(player.getByRole("button", { name: "第 1 格：答案 1", exact: true })).toBeVisible();
  } finally {
    await player.close();
  }
});
