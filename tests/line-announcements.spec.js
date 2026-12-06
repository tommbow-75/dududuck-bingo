import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";
import { createArrangingRoom } from "./firebase-helpers.js";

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
      await expect(marquee).toHaveText("阿寶完成第 1 條連線（本次新增 1 條）、小晴完成第 1 條連線（本次新增 1 條）");
    }
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test("連線廣播只完整滾動一次、音效只播一次，播完收起，重新整理後的最近廣播也只播一次", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  try {
    await player.addInitScript(() => {
      window.playedLineSounds = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) {
        start.apply(this, args);
        window.playedLineSounds += 1;
      };
    });
    await player.reload();
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await expect(player.getByText("你正在參賽。")).toBeVisible();
    await page.evaluate(() => { Math.random = () => 0; });
    const marquee = player.getByRole("status", { name: "連線廣播" });
    const next = page.getByRole("button", { name: "下一個", exact: true });
    for (let answer = 1; answer <= 4; answer += 1) {
      await next.click();
      await expect(player.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
    }

    await expect(marquee).toHaveText("阿寶完成第 1 條連線（本次新增 1 條）");
    expect(await marquee.locator("span").evaluate((span) => getComputedStyle(span).animationIterationCount)).toBe("1");
    await expect(marquee).toBeHidden({ timeout: 14_000 });
    expect(await player.evaluate(() => window.playedLineSounds)).toBe(1);

    await player.reload();
    await expect(marquee).toHaveText("阿寶完成第 1 條連線（本次新增 1 條）");
    await expect(marquee).toBeHidden({ timeout: 14_000 });
    await next.click();
    await expect(player.getByText("目前叫號：答案 5", { exact: true })).toBeVisible();
    await expect(marquee).toBeHidden();
  } finally {
    await player.close();
  }
});

test("續局等廣播播完，播放前開啟音效能聽到待播廣播", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  try {
    await player.addInitScript(() => {
      window.playedLineSounds = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) {
        start.apply(this, args);
        window.playedLineSounds += 1;
      };
    });
    const board = [1, 2, 3, 4, 10, 5, 6, 7, 8, 11, 12, 13, 9, 14, 15, 16];
    for (const [position, answer] of board.entries()) {
      await placeAnswer(player, position + 1, `答案 ${answer}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.evaluate(() => { Math.random = () => 0; });

    await player.reload();
    await expect(player.getByText("你正在參賽。")).toBeVisible();
    const enable = player.getByRole("button", { name: "開啟音效", exact: true });
    await expect(enable).toBeVisible();
    const marquee = player.getByRole("status", { name: "連線廣播" });
    const played = () => player.evaluate(() => window.playedLineSounds);
    expect(await played()).toBe(0);

    const next = page.getByRole("button", { name: "下一個", exact: true });
    for (let answer = 1; answer <= 10; answer += 1) {
      await next.click();
      await expect(player.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
      if (answer === 4) {
        await expect(marquee).toHaveText("阿寶完成第 1 條連線（本次新增 1 條）");
      }
    }
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    const nextRound = page.getByRole("button", { name: "準備下一局", exact: true });
    await expect(nextRound).toBeDisabled();
    await expect(page.getByText("連線廣播播完後即可準備下一局。")).toBeVisible();

    await expect(marquee).toHaveText("阿寶完成第 1 條連線（本次新增 1 條）");
    expect(await played()).toBe(0);
    await enable.click();
    await expect(enable).toBeHidden();
    expect(await played()).toBe(0);
    await expect(marquee).toHaveText("阿寶完成第 3 條連線（本次新增 2 條）", { timeout: 14_000 });
    await expect.poll(played).toBe(1);
    await expect(nextRound).toBeEnabled({ timeout: 14_000 });
    await nextRound.click();
    await expect(marquee).toBeHidden();
    expect(await played()).toBe(1);
  } finally {
    await player.close();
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
        await expect(marquee).toHaveText("阿寶完成第 2 條連線（本次新增 2 條）");
        await expect.poll(played).toBe(1);
      }
      if (answer === 12) {
        await expect(marquee).toHaveText("阿寶完成第 3 條連線（本次新增 1 條）", { timeout: 14_000 });
        await expect.poll(played).toBe(2);
      }
      if (answer === 15) {
        await expect.poll(played, { timeout: 14_000 }).toBe(3);
      }
    }

    expect(await played()).toBe(3);
    await page.reload();
    await expect(marquee).toHaveText("阿寶完成第 4 條連線（本次新增 1 條）", { timeout: 15_000 });
    await page.getByText("叫號紀錄", { exact: true }).click();
    expect(await played()).toBe(0);
  } finally {
    await player.close();
  }
});

async function startedRoom(request) {
  const room = await createArrangingRoom(request, 17);
  expect((await room.setBoard(16)).ok()).toBeTruthy();
  expect((await room.start()).ok()).toBeTruthy();
  const { host, player, roomUrl, options } = room;
  return (entry) => request.patch(`${roomUrl}.json`, options(host, {
    "calls/0": 1,
    lastCall: { answerId: "0", sequence: 1, revision: 0 },
    lineScore: { sequence: 1, revision: 0, totals: { [player.localId]: 2 }, hasAnnouncement: true },
    firstWinners: { sequence: 1, revision: 0, players: { [player.localId]: true } },
    "lineEvents/0": { sequence: 1, revision: 0, players: { 0: { uid: player.localId, nickname: "小夏", added: 1, ...entry } } },
  }));
}

test("廣播事件的累計條數必須與該次計分相符", async ({ request }) => {
  const call = await startedRoom(request);
  expect((await call({ total: 3 })).status()).toBe(401);
  expect((await call({ total: 0 })).status()).toBe(401);
  expect((await call({ total: 2 })).ok()).toBeTruthy();
});

test("缺少累計數的舊格式廣播事件仍可寫入", async ({ request }) => {
  const call = await startedRoom(request);
  expect((await call({})).ok()).toBeTruthy();
});
