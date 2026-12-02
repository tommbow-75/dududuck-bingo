import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";

test("同次叫號讓兩人連成一條時，全房收到同一則連線廣播", async ({ page, browser }) => {
  test.setTimeout(75_000);
  const first = await arrangeRoom(page, browser, { answerCount: 16 });
  const second = await browser.newPage(devices["Pixel 7"]);

  try {
    await second.goto(await page.getByRole("link", { name: "房間加入網址" }).getAttribute("href"));
    await second.getByLabel("暱稱").fill("小晴");
    await second.getByRole("button", { name: "加入房間" }).click();
    await Promise.all([first, second].map(async (player) => {
      for (let position = 1; position <= 16; position += 1) {
        await placeAnswer(player, position, `答案 ${position}`);
      }
    }));

    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await expect(first.getByText("你正在參賽。")).toBeVisible();
    await page.evaluate(() => { Math.random = () => 0; });
    const next = page.getByRole("button", { name: "下一個", exact: true });
    for (let answer = 1; answer <= 4; answer += 1) {
      await next.click();
      await expect(first.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
    }

    for (const viewer of [page, first, second]) {
      const marquee = viewer.getByRole("status", { name: "連線廣播" });
      await expect(marquee).toHaveText("阿寶新增 1 條線、小晴新增 1 條線");
    }
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test("5×5 雙對角線合併廣播一次，後續新增橫直線各播放一次音效", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    window.playedLineSounds = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      start.apply(this, args);
      window.playedLineSounds += 1;
    };
  });
  const player = await arrangeRoom(page, browser, { boardSize: 5, answerCount: 25 });

  try {
    const board = [
      1, 10, 11, 12, 5,
      13, 2, 16, 6, 17,
      14, 18, 9, 19, 20,
      15, 7, 21, 3, 22,
      8, 23, 24, 25, 4,
    ];
    for (const [index, answer] of board.entries()) {
      await placeAnswer(player, index + 1, `答案 ${answer}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await expect(player.getByText("你正在參賽。")).toBeVisible();
    await page.evaluate(() => { Math.random = () => 0; });
    const next = page.getByRole("button", { name: "下一個", exact: true });
    const marquee = page.getByRole("status", { name: "連線廣播" });
    const played = () => page.evaluate(() => window.playedLineSounds);

    for (let answer = 1; answer <= 16; answer += 1) {
      await next.click();
      await expect(page.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
      if (answer === 8) {
        await expect(marquee).toBeHidden();
      }
      if (answer === 9) {
        await expect(marquee).toHaveText("阿寶新增 2 條線");
        await expect.poll(played).toBe(1);
      }
      if (answer === 12) {
        await expect(marquee).toHaveText("阿寶新增 1 條線");
        await expect.poll(played).toBe(2);
      }
      if (answer === 15) {
        await expect.poll(played).toBe(3);
      }
    }

    expect(await played()).toBe(3);
    await page.reload();
    await expect(marquee).toHaveText("阿寶新增 1 條線");
    await page.getByText("叫號紀錄", { exact: true }).click();
    expect(await played()).toBe(0);
  } finally {
    await player.close();
  }
});
