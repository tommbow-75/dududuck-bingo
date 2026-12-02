import { expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";
import { createArrangingRoom } from "./firebase-helpers.js";

test("房主選擇參賽後可以排格，隨機叫出所有答案並自動標記", async ({ page, browser }) => {
  test.setTimeout(75_000);
  const spectator = await arrangeRoom(page, browser, { answerCount: 17, placementQuota: 20 });

  try {
    const optIn = page.getByRole("checkbox", { name: "房主也參賽" });
    await expect(optIn).not.toBeChecked();
    await optIn.check();
    for (let index = 1; index <= 16; index += 1) {
      await placeAnswer(page, index, `答案 ${index}`);
    }
    await expect(page.getByRole("list", { name: "入房名單" })).toContainText("房主 已填滿");

    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.getByRole("button", { name: "只讓已填完的人參賽" }).click();
    await expect(page.getByText("你正在參賽。")).toBeVisible();
    await expect(optIn).toBeHidden();
    await expect(spectator.getByText("你正在旁觀本局。")).toBeVisible();

    const next = page.getByRole("button", { name: "下一個", exact: true });
    const history = spectator.getByRole("list", { name: "叫號紀錄" });
    await expect(spectator.getByRole("button", { name: "下一個" })).toBeHidden();
    await spectator.getByText("叫號紀錄", { exact: true }).click();
    for (let index = 1; index <= 17; index += 1) {
      await next.click();
      await expect(history.getByRole("listitem")).toHaveCount(index);
    }

    const published = await history.getByRole("listitem").allTextContents();
    expect(new Set(published).size).toBe(17);
    expect(published).toContain("答案 17");
    const board = page.getByRole("region", { name: "我的棋盤" });
    await expect(board.getByRole("button", { name: /已標記/ })).toHaveCount(16);
    await expect(next).toBeDisabled();
    await expect(spectator.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
    await expect(spectator.getByText(`目前叫號：${published.at(-1)}`)).toBeVisible();
    const finalScore = spectator.getByRole("table", { name: "最終成績" }).locator("tbody tr");
    await expect(finalScore.getByRole("cell")).toHaveText(["1", "房主", "10", "1", "獲勝"]);

    await spectator.reload();
    await spectator.getByText("叫號紀錄", { exact: true }).click();
    await expect(spectator.getByRole("list", { name: "叫號紀錄" }).getByRole("listitem"))
      .toHaveCount(17);
    await expect(finalScore.getByRole("cell")).toHaveText(["1", "房主", "10", "1", "獲勝"]);
  } finally {
    await spectator.close();
  }
});

test("並發叫號只能公布一筆，禁止非房主、重複答案及舊棋盤版本", async ({ request }) => {
  const { host, player, roomUrl, options, start, setBoard } = await createArrangingRoom(request, 17);
  expect((await setBoard(16)).ok()).toBeTruthy();
  expect((await start()).ok()).toBeTruthy();

  function publish(session, answerId, sequence, revision = 0) {
    return request.patch(`${roomUrl}.json`, options(session, {
      [`calls/${answerId}`]: sequence,
      lastCall: { answerId, sequence, revision },
      lineScore: { sequence, revision, totals: { [player.localId]: 0 }, hasAnnouncement: false },
    }));
  }

  expect((await publish(player, "0", 1)).status()).toBe(401);
  const [first, second] = await Promise.all([
    publish(host, "0", 1),
    publish(host, "1", 1),
  ]);
  expect([first.status(), second.status()].sort()).toEqual([200, 401]);

  const accepted = first.ok() ? "0" : "1";
  const remaining = first.ok() ? "1" : "0";
  expect((await publish(host, accepted, 2)).status()).toBe(401);
  expect((await publish(host, remaining, 2)).ok()).toBeTruthy();
  expect((await publish(host, "2", 3, 1)).status()).toBe(401);
});
