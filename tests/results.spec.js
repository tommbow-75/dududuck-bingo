import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";
import { createArrangingRoom } from "./firebase-helpers.js";

async function joinRoom(browser, url, nickname) {
  const page = await browser.newPage(devices["Pixel 7"]);
  await page.goto(url);
  await page.getByLabel("暱稱").fill(nickname);
  await page.getByRole("button", { name: "加入房間" }).click();
  return page;
}

async function fillBoard(page, order) {
  for (const [position, answer] of order.entries()) {
    await placeAnswer(page, position + 1, `答案 ${answer}`);
  }
}

test("同次達標者並列獲勝，續玩後成績依最後連線數與入房順序排列", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const first = await arrangeRoom(page, browser, { answerCount: 17 });
  const url = await page.getByRole("link", { name: "房間加入網址" }).getAttribute("href");
  const second = await joinRoom(browser, url, "小晴");
  const third = await joinRoom(browser, url, "小夏");

  try {
    await page.getByRole("combobox", { name: "叫號模式", exact: true }).selectOption("manual");
    await Promise.all([
      fillBoard(first, [7, 1, 2, 3, 4, 8, 9, 10, 5, 11, 12, 13, 6, 14, 15, 16]),
      fillBoard(second, [1, 2, 3, 7, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
      fillBoard(third, [1, 2, 3, 8, 4, 5, 6, 9, 7, 10, 11, 12, 13, 14, 15, 17]),
    ]);
    await expect(page.getByText("所有玩家都已填滿棋盤。")).toBeVisible();
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();

    const finish = page.getByRole("button", { name: "結束遊戲", exact: true });
    await expect(finish).toBeEnabled();
    const pick = page.getByRole("combobox", { name: "選擇要叫出的答案" });
    const publish = page.getByRole("button", { name: "公布答案" });
    for (let index = 1; index <= 7; index += 1) {
      await pick.selectOption({ label: `答案 ${index}` });
      await publish.click();
      await expect(first.getByText(`目前叫號：答案 ${index}`, { exact: true })).toBeVisible();
    }

    await expect(first.getByText("阿寶、小晴並列獲勝。")).toBeVisible();
    await expect(first.getByRole("status", { name: "連線廣播" }))
      .toContainText("阿寶完成第 2 條連線（本次新增 2 條）");
    await expect(finish).toBeEnabled();
    await pick.selectOption({ label: "答案 8" });
    await publish.click();
    await expect(third.getByRole("status", { name: "連線廣播" }))
      .toContainText("小夏完成第 1 條連線（本次新增 1 條）", { timeout: 14_000 });
    await finish.click();

    const spectator = await joinRoom(browser, url, "小花");
    try {
      await expect(spectator.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
      await expect(spectator.getByText("目前叫號：答案 8")).toBeVisible();
      await expect(spectator.getByRole("status", { name: "連線廣播" }))
        .toContainText("小夏完成第 1 條連線（本次新增 1 條）");
      const rows = spectator.getByRole("table", { name: "最終成績" }).locator("tbody tr");
      await expect(rows).toHaveCount(3);
      const standings = await Promise.all((await rows.all()).map((row) =>
        row.getByRole("cell").allTextContents()));
      expect(standings).toEqual([
        ["1", "阿寶", "2", "獲勝"],
        ["1", "小晴", "2", "獲勝"],
        ["3", "小夏", "1", ""],
      ]);
    } finally {
      await spectator.close();
    }
  } finally {
    await Promise.all([first.close(), second.close(), third.close()]);
  }
});

test("手動結束和叫號同時提交時，只接受實際進度相符的結果", async ({ request }) => {
  const { host, player, roomUrl, options, start, setBoard } = await createArrangingRoom(request, 17);
  expect((await setBoard(16)).ok()).toBeTruthy();
  expect((await start()).ok()).toBeTruthy();

  const totals = { [player.localId]: 0 };
  const finish = (sequence) => request.put(`${roomUrl}/finish.json`, options(host, {
    sequence, revision: 0, reason: "host", totals,
  }));
  const call = (answerId, sequence) => request.patch(`${roomUrl}.json`, options(host, {
    [`calls/${answerId}`]: sequence,
    lastCall: { answerId, sequence, revision: 0 },
    lineScore: { sequence, revision: 0, totals, hasAnnouncement: false },
  }));

  const [finished, called] = await Promise.all([finish(0), call("0", 1)]);
  expect([finished.status(), called.status()].sort()).toEqual([200, 401]);
  const sequence = called.ok() ? 1 : 0;
  if (!finished.ok()) expect((await finish(sequence)).ok()).toBeTruthy();

  const finishRecord = await request.get(`${roomUrl}/finish.json`, options(player));
  expect(await finishRecord.json()).toEqual({ sequence, revision: 0, reason: "host", totals });
  const callsRecord = await request.get(`${roomUrl}/calls.json`, options(player));
  expect((await callsRecord.json())?.[0] ?? null).toBe(sequence === 1 ? 1 : null);
  expect((await call("1", sequence + 1)).status()).toBe(401);
});
