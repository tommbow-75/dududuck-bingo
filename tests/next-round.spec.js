import { devices, expect, test } from "@playwright/test";
import { fillAnswers, arrangeRoom, placeAnswer, expandSettings } from "./room-helpers.js";
import { createArrangingRoom } from "./firebase-helpers.js";

test("沿用原房間與 QR Code 續局，保留設定並清除前局進度", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const player = await arrangeRoom(page, browser, { answerCount: 17, placementQuota: 20 });
  const link = page.getByRole("link", { name: "房間加入網址" });
  const roomUrl = await link.getAttribute("href");
  const qr = page.getByRole("img", { name: "加入房間的 QR Code" });
  await expect(qr).toBeVisible();
  const qrSource = await qr.getAttribute("src");
  const spectator = await browser.newPage(devices["Pixel 7"]);

  try {
    await page.getByRole("combobox", { name: "叫號模式", exact: true }).selectOption("manual");
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();

    await spectator.goto(roomUrl);
    await spectator.getByLabel("暱稱").fill("小晴");
    await spectator.getByRole("button", { name: "加入房間" }).click();
    await expect(spectator.getByText("你正在旁觀本局。")).toBeVisible();

    const answer = page.getByRole("combobox", { name: "選擇要叫出的答案" });
    const publish = page.getByRole("button", { name: "公布答案" });
    for (let index = 1; index <= 4; index += 1) {
      await answer.selectOption({ label: `答案 ${index}` });
      await publish.click();
      await expect(player.getByText(`目前叫號：答案 ${index}`, { exact: true })).toBeVisible();
    }
    await expect(player.getByRole("status", { name: "連線廣播" })).toContainText("阿寶完成第 1 條連線（本次新增 1 條）");
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    const previousResult = spectator.getByRole("table", { name: "最終成績" });
    await expect(previousResult.getByRole("columnheader", { name: "達標名次" })).toBeVisible();
    await expect(previousResult.locator("tbody td")).toHaveText(["1", "阿寶", "1", "1", "獲勝"]);

    const next = page.getByRole("button", { name: "準備下一局", exact: true });
    await expect(player.getByRole("button", { name: "準備下一局" })).toHaveCount(0);
    await expect(next).toBeVisible({ timeout: 5_000 });
    await next.click();

    await expect(page).toHaveURL(roomUrl);
    await expect(link).toHaveAttribute("href", roomUrl);
    await expect(qr).toHaveAttribute("src", qrSource);
    await expect(player).toHaveURL(roomUrl);
    await expect(spectator).toHaveURL(roomUrl);
    await expandSettings(spectator);
    await expect(spectator.getByText("房主正在準備遊戲。")).toBeVisible();
    await expect(player.getByRole("table", { name: "最終成績" })).toBeHidden();

    await expect(page.getByLabel("棋盤尺寸")).toHaveValue("4");
    await expect(page.getByLabel("勝利門檻")).toHaveValue("1");
    await expect(page.getByRole("checkbox", { name: "啟用取名次" })).toBeChecked();
    await expect(page.getByRole("spinbutton", { name: "取名人數", exact: true })).toHaveValue("20");
    await expect(spectator.getByText("取 20 名", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "遊戲設定" })
      .getByLabel("叫號模式", { exact: true })).toHaveValue("manual");
    const answers = page.getByRole("group", { name: "答案清單", exact: true });
    const previous = Array.from({ length: 17 }, (_, index) => `答案 ${index + 1}`).join("\n");
    await expect.poll(() => answers.getByRole("textbox").evaluateAll(
      (inputs) => inputs.map(({ value }) => value),
    )).toEqual([...previous.split("\n"), ""]);
    await fillAnswers(page, previous.replace("答案 17", "新答案"));
    await page.getByRole("button", { name: "開放填格" }).click();

    for (const member of [player, spectator]) {
      await expect(member.getByRole("region", { name: "我的棋盤" })).toBeVisible();
      await expect(member.getByRole("button", { name: "第 1 格：空白" })).toBeVisible();
      await expandSettings(member);
      await expect(member.getByRole("list", { name: "已確定的答案清單" })).toContainText("新答案");
    }
    await expect(page.getByRole("button", { name: "開始遊戲", exact: true })).toBeDisabled();
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(spectator, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.getByRole("button", { name: "只讓已填完的人參賽" }).click();

    await expect(player.getByText("你正在旁觀本局。")).toBeVisible();
    await expect(spectator.getByText("你正在參賽。")).toBeVisible();
    await expect(spectator.getByText("等候房主叫號。")).toBeVisible();
    await expect(spectator.getByRole("status", { name: "連線廣播" })).toBeHidden();
    await answer.selectOption({ label: "答案 1" });
    await publish.click();
    await expect(spectator.getByText("目前叫號：答案 1")).toBeVisible();
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    const result = spectator.getByRole("table", { name: "最終成績" });
    await expect(result.locator("tbody td")).toHaveText(["1", "小晴", "0", "", ""]);
    await expect(result).not.toContainText("阿寶");
    await expect(result).not.toContainText("獲勝");
  } finally {
    await Promise.all([player.close(), spectator.close()]);
  }
});

test("續局只允許原房主完整重置，並拒絕前局棋盤回寫", async ({ request }) => {
  const { host, player, roomUrl, options, start, setBoard } = await createArrangingRoom(request);
  expect((await setBoard(16)).ok()).toBeTruthy();
  expect((await start()).ok()).toBeTruthy();

  const setup = { phase: "draft", boardSize: 4, winningLines: 1, boardRevision: 1, roundNumber: 2 };
  const reset = (session, fields) => request.patch(`${roomUrl}.json`, options(session, { setup, ...fields }));
  const cleanup = {
    boards: null, calls: null, lastCall: null, lineScore: null, lineEvents: null, firstWinners: null, finish: null,
  };
  expect((await reset(host, cleanup)).status()).toBe(401);

  const final = await request.put(`${roomUrl}/finish.json`, options(host, {
    sequence: 0, revision: 0, reason: "host", totals: { [player.localId]: 0 },
  }));
  expect(final.ok()).toBeTruthy();
  expect((await reset(player, cleanup)).status()).toBe(401);
  expect((await reset(host, {})).status()).toBe(401);
  expect((await reset(host, cleanup)).ok()).toBeTruthy();

  const reopen = await request.patch(`${roomUrl}/setup.json`, options(host, { phase: "arranging" }));
  expect(reopen.ok()).toBeTruthy();
  expect((await setBoard(16)).status()).toBe(401);
});
