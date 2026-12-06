import { expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer, expandSettings } from "./room-helpers.js";
import { createArrangingRoom } from "./firebase-helpers.js";

test("手選開局後房主只主持，可公布未叫答案且全房同步標記", async ({ page, browser }) => {
  test.setTimeout(60_000);
  const player = await arrangeRoom(page, browser, { answerCount: 17 });

  try {
    const hostParticipation = page.getByRole("checkbox", { name: "房主也參賽" });
    await hostParticipation.check();
    await placeAnswer(page, 1, "答案 1");

    const mode = page.getByRole("combobox", { name: "叫號模式", exact: true });
    await expect(mode).toHaveValue("random");
    await mode.selectOption("manual");
    await expect(hostParticipation).toBeHidden();
    await expect(page.getByRole("region", { name: "我的棋盤" })).toBeHidden();
    const start = page.getByRole("button", { name: "開始遊戲", exact: true });
    await expect(start).toBeDisabled();

    for (let index = 1; index <= 16; index += 1) {
      await placeAnswer(player, index, `答案 ${index}`);
    }
    await start.click();
    await expandSettings(player);
    await expect(player.getByText("叫號模式：手選")).toBeVisible();
    await expect(mode).toBeHidden();
    await expect(page.getByRole("button", { name: "下一個" })).toBeHidden();
    await expect(page.getByRole("region", { name: "我的棋盤" })).toBeHidden();
    await expect(player.getByRole("button", { name: "公布答案" })).toBeHidden();

    const answers = page.getByRole("combobox", { name: "選擇要叫出的答案" });
    const publish = page.getByRole("button", { name: "公布答案" });
    await answers.selectOption({ label: "答案 17" });
    await publish.click();
    await expect(player.getByText("目前叫號：答案 17", { exact: true })).toBeVisible();
    await expect(player.getByRole("button", { name: /已標記/ })).toHaveCount(0);
    await expect(answers.getByRole("option", { name: "答案 17", exact: true })).toHaveCount(0);

    await answers.selectOption({ label: "答案 2" });
    await publish.click();
    await expect(player.getByRole("button", { name: "第 2 格：答案 2（已標記）" })).toBeVisible();
  } finally {
    await player.close();
  }
});

test("資料庫拒絕手選房主參賽與開局後切換模式", async ({ request }) => {
  const { host, roomUrl, options, start, setBoard } = await createArrangingRoom(request);
  const updateSetup = (data) => request.patch(`${roomUrl}/setup.json`, options(host, data));

  expect((await updateSetup({ hostParticipates: true })).ok()).toBeTruthy();
  expect((await updateSetup({ callMode: "manual" })).status()).toBe(401);
  expect((await updateSetup({ callMode: "manual", hostParticipates: false })).ok()).toBeTruthy();

  const hostBoard = await request.put(`${roomUrl}/boards/${host.localId}.json`, options(host, {
    revision: 0,
    cells: { "0": "0" },
    answerCells: { "0": "0" },
  }));
  expect(hostBoard.status()).toBe(401);

  expect((await setBoard(16)).ok()).toBeTruthy();
  expect((await start()).ok()).toBeTruthy();
  expect((await updateSetup({ callMode: "random" })).status()).toBe(401);
  expect((await updateSetup({ hostParticipates: true })).status()).toBe(401);
});
