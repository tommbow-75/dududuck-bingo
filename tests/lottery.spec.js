import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, expectNoSideScroll, expectPoolFrame, expectPoolFrames, openRoom, placeAnswer } from "./room-helpers.js";
import { signInHost } from "./room-helpers.js";

function pool(id, prizes, name = id) {
  return { id, name, order: 0, version: 0, prizeCount: prizes.length,
    prizes: prizes.map((prize, order) => ({ id: `${id}-${order}`, name: `獎項 ${order + 1}`, quantity: 1, operator: ">=", value: 0, ...prize, order })) };
}

function storedRoom(request, url) {
  const id = new URL(url).searchParams.get("room");
  const endpoint = `http://127.0.0.1:9000/rooms/${id}`;
  const options = { params: { ns: "demo-dududuck-bingo-default-rtdb" }, headers: { Authorization: "Bearer owner" } };
  return {
    patch: (data) => request.patch(`${endpoint}.json`, { ...options, data }),
    get: async (path = "") => (await request.get(`${endpoint}${path ? `/${path}` : ""}.json`, options)).json(),
  };
}

async function seedFinished(page, request, pools, scores = [2, 3], boardSize = 4) {
  await openRoom(page);
  const stored = storedRoom(request, page.url());
  const players = scores.map((total, index) => ({ uid: `player-${index}`, nickname: `玩家${index + 1}`, total }));
  const cells = Object.fromEntries(Array.from({ length: boardSize ** 2 }, (_, index) => [String(index), String(index)]));
  expect((await stored.patch({
    setup: { phase: "playing", boardSize, winningLines: 1, callMode: "random", hostParticipates: false,
      placementQuota: 0, boardRevision: 0, roundNumber: 1, startingPlayerUid: players[0].uid, hostActivity: Date.now() },
    answers: Array.from({ length: boardSize ** 2 }, (_, index) => `答案 ${index + 1}`),
    members: Object.fromEntries(players.map(({ uid, nickname }, index) => [uid, { nickname, joinedAt: index + 1 }])),
    boards: { [players[0].uid]: { revision: 0, cells, answerCells: cells } },
    finish: { revision: 0, sequence: 0, reason: "host", totals: Object.fromEntries(players.map(({ uid, total }) => [uid, total])) },
    prizePools: Object.fromEntries(pools.map((value, order) => [value.id, { ...value, order }])),
  })).ok()).toBeTruthy();
  await expect(page.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
  return stored;
}

async function draw(page, name) {
  const article = page.getByRole("article", { name, exact: true });
  await article.getByRole("button", { name: "抽出整池" }).click();
  await expect(article).toContainText("已抽獎，結果已保存。");
  return article;
}

async function leaveFirst(page, action) {
  await page.getByRole("button", { name: action, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "確認發獎與未抽獎池" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function publishBonus(page, name) {
  await page.getByRole("button", { name: "新增加碼獎池" }).click();
  const editor = page.getByRole("form", { name: "獎池設定" });
  await editor.getByLabel("獎池名稱").fill(name);
  await editor.getByLabel("獎項名稱").fill("禮物");
  await editor.getByRole("button", { name: "公布獎池" }).click();
  await expect(page.getByRole("article", { name, exact: true })).toBeVisible();
}

test("無獎池的普通關房提醒期間另一房主分頁加碼，停止關房並重新確認", async ({ page, context, request }) => {
  const stored = await seedFinished(page, request, [], [0]);
  const second = await context.newPage();
  try {
    await second.goto(page.url());
    await page.getByRole("button", { name: "關閉房間", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "關閉房間", exact: true });
    await expect(dialog).toBeVisible();
    await publishBonus(second, "新加碼池");
    await expect(page.getByRole("article", { name: "新加碼池" })).toBeVisible();
    const previous = await stored.get();
    await dialog.getByRole("button", { name: "確認關房" }).click();
    await expect(page.locator(".close-room-feedback")).toContainText("重新確認");
    await expect(page.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
    expect(await stored.get()).toEqual(previous);
  } finally { await second.close(); }
});

for (const action of ["準備下一局", "關閉房間"]) {
  for (const stage of ["第一次", "第二次"]) {
    test(`${action}的${stage}提醒期間另一房主分頁變更抽獎資料，停止清除並重新確認`, async ({ page, context, request }) => {
      const stored = await seedFinished(page, request, [pool("changed", [{}], "待抽池")], [0]);
      const second = await context.newPage();
      try {
        await second.goto(page.url());
        let dialog = await leaveFirst(page, action);
        if (stage === "第一次") {
          await draw(second, "待抽池");
          await expect(page.getByRole("article", { name: "待抽池" })).toContainText("已抽獎，結果已保存。");
        } else {
          await dialog.getByRole("button", { name: "已確認，繼續" }).click();
          dialog = page.getByRole("dialog", { name: "最後確認" });
          await expect(dialog).toBeVisible();
          await publishBonus(second, "新加碼池");
          await expect(page.getByRole("article", { name: "新加碼池" })).toBeVisible();
        }
        const previous = await stored.get();
        const confirmation = stage === "第一次" ? "已確認，繼續" : action === "關閉房間" ? "確認關房" : "確認準備下一局";
        await dialog.getByRole("button", { name: confirmation }).click();
        await expect(page.locator(".lottery-feedback")).toContainText("重新確認");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
        expect(await stored.get()).toEqual(previous);
      } finally { await second.close(); }
    });
  }
}

test("房主可建立獎池並保留零條線條件", async ({ page }) => {
  await openRoom(page);
  await page.getByRole("button", { name: "新增獎池", exact: true }).click();
  const editor = page.getByRole("form", { name: "獎池設定" });
  await editor.getByLabel("獎池名稱").fill("參加獎");
  await editor.getByLabel("獎項名稱").fill("禮物");
  await editor.getByLabel("中獎人數").fill("2");
  await editor.getByLabel("比較符號").selectOption(">=");
  await editor.getByLabel("最終連線數").fill("0");
  await editor.getByRole("button", { name: "公布獎池" }).click();
  await expect(page.getByRole("article", { name: "參加獎" })).toContainText("禮物：2 人，最終連線數 >= 0");
  await page.reload();
  await expect(page.getByRole("article", { name: "參加獎" })).toBeVisible();
  await page.getByRole("article", { name: "參加獎" }).getByRole("button", { name: "刪除獎池" }).click();
  await expect(page.getByRole("article", { name: "參加獎" })).toHaveCount(0);
});

test("整池最大發獎數優先於逐項抽選，跨池可再次中獎且同名獎項互相獨立", async ({ page, request }) => {
  const prizes = [{ name: "禮物", operator: ">=", value: 2 }, { name: "禮物", operator: "=", value: 2 }];
  const stored = await seedFinished(page, request, [pool("main", prizes, "主獎池"), pool("bonus", prizes, "加碼池")]);
  for (const name of ["主獎池", "加碼池"]) {
    const article = await draw(page, name);
    await expect(article.locator("li").nth(0)).toContainText("中獎 1 人：玩家2；缺額 0 人");
    await expect(article.locator("li").nth(1)).toContainText("中獎 1 人：玩家1；缺額 0 人");
    await expect(article.getByRole("button", { name: "抽出整池" })).toHaveCount(0);
  }
  const saved = await stored.get("lotteryResults");
  expect(saved.main.prizes.map(({ winnerCount }) => winnerCount)).toEqual([1, 1]);
  await page.reload();
  await expect(page.getByRole("article", { name: "主獎池" })).toContainText("玩家2");
  expect(await stored.get("lotteryResults")).toEqual(saved);
});

test("人數不足以整池重疊計算，總數相同時優先前獎並保存零人缺額", async ({ page, request }) => {
  const stored = await seedFinished(page, request, [pool("priority", [
    { name: "優先", value: 2 }, { name: "其次", value: 2 }, { name: "無人符合", operator: "=", value: 10 },
  ], "優先池")], [2]);
  const article = page.getByRole("article", { name: "優先池" });
  await expect(article).toContainText("整池將缺額 2 人");
  await draw(page, "優先池");
  await expect(article.locator("li").nth(0)).toContainText("中獎 1 人：玩家1；缺額 0 人");
  await expect(article.locator("li").nth(1)).toContainText("中獎 0 人：無；缺額 1 人");
  const result = await stored.get("lotteryResults/priority");
  expect(result.prizes.map(({ winnerCount, shortage }) => [winnerCount, shortage])).toEqual([[1, 0], [0, 1], [0, 1]]);
});

for (const boardSize of [4, 5]) {
  test(`${boardSize}×${boardSize} 五種比較符號涵蓋低於等於高於邊界與零條線`, async ({ page, request }) => {
    test.setTimeout(60_000);
    const expected = { "=": ["玩家3"], ">=": ["玩家3", "玩家4"], "<=": ["玩家1", "玩家2", "玩家3"], ">": ["玩家4"], "<": ["玩家1", "玩家2"] };
    const operators = Object.keys(expected);
    const pools = operators.map((operator, index) => pool(`boundary-${index}`, [{ operator, value: 2, quantity: 5 }], `比較 ${operator}`));
    pools.push(pool("zero", [{ operator: ">=", value: 0, quantity: 5 }], "零門檻"));
    const stored = await seedFinished(page, request, pools, [0, 1, 2, 3], boardSize);
    for (const [index, operator] of operators.entries()) {
      await draw(page, `比較 ${operator}`);
      const result = await stored.get(`lotteryResults/boundary-${index}`);
      expect((result.prizes[0].winners ?? []).map(({ nickname }) => nickname).sort()).toEqual(expected[operator]);
      expect(result.prizes[0].shortage).toBe(5 - expected[operator].length);
    }
    await draw(page, "零門檻");
    expect((await stored.get("lotteryResults/zero")).prizes[0].winnerCount).toBe(4);
  });
}

test("同房主多分頁同時抽選與快速連點只保存一份，參賽者與旁觀者共享名單", async ({ page, context, browser, request }) => {
  const stored = await seedFinished(page, request, [pool("race", [{ quantity: 2 }], "共同池")], [0, 1, 2]);
  const second = await context.newPage();
  const spectator = await browser.newPage(devices["Pixel 7"]);
  try {
    await second.goto(page.url());
    await spectator.goto(page.url());
    await spectator.getByLabel("暱稱").fill("旁觀者");
    await spectator.getByRole("button", { name: "加入房間" }).click();
    await expect(spectator.getByRole("article", { name: "共同池" })).toBeVisible();
    await expect(spectator.getByRole("button", { name: "抽出整池" })).toHaveCount(0);
    await Promise.all([page, second].map(async (tab) => {
      const button = tab.getByRole("button", { name: "抽出整池" });
      await button.scrollIntoViewIfNeeded();
      const bounds = await button.boundingBox();
      await tab.mouse.dblclick(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    }));
    for (const tab of [page, second, spectator]) await expect(tab.getByRole("article", { name: "共同池" })).toContainText("已抽獎，結果已保存。");
    const saved = await stored.get("lotteryResults/race");
    expect(new Set(saved.prizes[0].winners.map(({ uid }) => uid)).size).toBe(2);
    const summary = await page.locator(".lottery-winners").allTextContents();
    expect(await second.locator(".lottery-winners").allTextContents()).toEqual(summary);
    expect(await spectator.locator(".lottery-winners").allTextContents()).toEqual(summary);
    await page.reload();
    await expect(page.locator(".lottery-winners")).toHaveText(summary);
    expect(await stored.get("lotteryResults/race")).toEqual(saved);
  } finally { await Promise.all([second.close(), spectator.close()]); }
});

test("提交前失敗不公布人選；提交成功但回應遺失後恢復已保存的唯一結果", async ({ page, request }) => {
  const stored = await seedFinished(page, request, [pool("network", [{ quantity: 1 }], "網路池")], [0, 1]);
  const isWrite = (request) => request.method() === "PATCH" && request.postData()?.includes("lotteryResults/network");
  await page.route("**/rooms/*.json?*", async (route) => {
    if (isWrite(route.request())) await route.abort("failed");
    else await route.continue();
  });
  await page.getByRole("button", { name: "抽出整池" }).click();
  await expect(page.locator(".lottery-feedback")).toContainText("未能確認抽獎完成");
  await expect(page.locator(".lottery-winners")).toHaveCount(0);
  expect(await stored.get("lotteryResults/network")).toBeNull();
  await page.unroute("**/rooms/*.json?*");
  await page.route("**/rooms/*.json?*", async (route) => {
    if (isWrite(route.request())) { await route.fetch(); await route.abort("failed"); }
    else await route.continue();
  });
  await draw(page, "網路池");
  const saved = await stored.get("lotteryResults/network");
  expect(saved.prizes[0].winnerCount).toBe(1);
  await page.unroute("**/rooms/*.json?*");
  await page.reload();
  await expect(page.getByRole("article", { name: "網路池" })).toContainText("已抽獎，結果已保存。");
  expect(await stored.get("lotteryResults/network")).toEqual(saved);
});

test("獎項可編輯刪除與排列，開局後鎖定；加碼公開後可抽離線玩家與參賽房主", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  const spectator = await browser.newPage(devices["Pixel 7"]);
  try {
    await page.getByRole("button", { name: "新增獎池", exact: true }).click();
    const editor = page.getByRole("form", { name: "獎池設定" });
    await editor.getByLabel("獎池名稱").fill("開局前獎池");
    await editor.getByLabel("獎項名稱").fill("小獎");
    await editor.getByRole("button", { name: "新增獎項" }).click();
    const awards = editor.locator("fieldset");
    await awards.nth(1).getByLabel("獎項名稱").fill("大獎");
    await awards.nth(1).getByRole("button", { name: "上移獎項" }).click();
    await expect(awards.nth(0).getByLabel("獎項名稱")).toHaveValue("大獎");
    await editor.getByRole("button", { name: "公布獎池" }).click();
    const existing = page.getByRole("article", { name: "開局前獎池" });
    await expect(existing.locator("li").nth(0)).toContainText("大獎");
    await existing.getByRole("button", { name: "編輯獎池" }).click();
    await awards.nth(1).getByRole("button", { name: "刪除獎項" }).click();
    await editor.getByLabel("中獎人數").fill("2");
    await editor.getByRole("button", { name: "公布獎池" }).click();
    await expect(existing.locator("li")).toHaveCount(1);
    await page.getByRole("checkbox", { name: "房主也參賽" }).check();
    await Promise.all([page, player].map(async (tab) => {
      for (let position = 1; position <= 16; position += 1) await placeAnswer(tab, position, `答案 ${position}`);
    }));
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await expect(existing.getByRole("button", { name: "編輯獎池" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "新增獎池", exact: true })).toBeHidden();
    await spectator.goto(page.url());
    await spectator.getByLabel("暱稱").fill("旁觀者");
    await spectator.getByRole("button", { name: "加入房間" }).click();
    await expect(spectator.getByRole("article", { name: "開局前獎池" })).toContainText("大獎：2 人");
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    await page.getByRole("button", { name: "新增加碼獎池" }).click();
    await editor.getByLabel("獎池名稱").fill("現場加碼");
    await editor.getByLabel("獎項名稱").fill("禮物");
    await editor.getByLabel("中獎人數").fill("2");
    await editor.getByRole("button", { name: "公布獎池" }).click();
    await expect(spectator.getByRole("article", { name: "現場加碼" })).toContainText("尚未抽獎");
    await player.context().setOffline(true);
    for (const name of ["開局前獎池", "現場加碼"]) {
      const article = await draw(page, name);
      await expect(article).toContainText("房主");
      await expect(article).toContainText("阿寶");
      await expect(article).not.toContainText("旁觀者");
      await expect(spectator.getByRole("article", { name })).toContainText("阿寶");
    }
    await player.context().setOffline(false);
    await expect(player.getByRole("article", { name: "現場加碼" })).toContainText("已抽獎，結果已保存。");
  } finally { await Promise.all([player.context().close(), spectator.context().close()]); }
});

async function publishPool(page, name) {
  await page.getByRole("button", { name: "新增獎池", exact: true }).click();
  const editor = page.getByRole("form", { name: "獎池設定" });
  await editor.getByLabel("獎池名稱").fill(name);
  await editor.getByLabel("獎項名稱").fill("禮物");
  await editor.getByRole("button", { name: "公布獎池" }).click();
  await expect(page.getByRole("article", { name, exact: true })).toBeVisible();
}

test("房內獎池清單依序標號、三色輪流，房主、玩家、旁觀者一致", async ({ page, browser }) => {
  test.setTimeout(60_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  const spectator = await browser.newPage(devices["Pixel 7"]);
  try {
    for (const name of ["甲池", "乙池", "丙池", "丁池"]) await publishPool(page, name);
    for (const tab of [page, player]) await expectPoolFrames(tab.getByRole("article"), ["黃", "藍", "紅", "黃"]);

    await page.getByRole("article", { name: "乙池" }).getByRole("button", { name: "刪除獎池" }).click();
    for (const tab of [page, player]) await expectPoolFrames(tab.getByRole("article"), ["黃", "藍", "紅"]);
    await expect(player.getByRole("article").nth(1)).toHaveAccessibleName("丙池");

    await player.getByRole("button", { name: "一鍵填格", exact: true }).click();
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await spectator.goto(page.url());
    await spectator.getByLabel("暱稱").fill("旁觀者");
    await spectator.getByRole("button", { name: "加入房間" }).click();
    await expectPoolFrames(spectator.getByRole("article"), ["黃", "藍", "紅"]);
    for (const tab of [page, player, spectator]) await expectNoSideScroll(tab);
  } finally { await Promise.all([player.context().close(), spectator.context().close()]); }
});

test("房內獎池編輯表單標示該獎池在清單中的序號與底色，清單刪除後跟著重排", async ({ page }) => {
  await openRoom(page);
  for (const name of ["甲池", "乙池", "丙池"]) await publishPool(page, name);
  const editor = page.getByRole("form", { name: "獎池設定" });
  await page.getByRole("button", { name: "新增獎池", exact: true }).click();
  await expectPoolFrame(editor, 4, "黃");
  const above = await editor.getByRole("button", { name: "新增獎項" }).boundingBox();
  const below = await editor.getByRole("button", { name: "公布獎池" }).boundingBox();
  expect(below.y - (above.y + above.height)).toBeGreaterThanOrEqual(8);
  await editor.getByRole("button", { name: "取消編輯" }).click();

  await page.getByRole("article", { name: "乙池" }).getByRole("button", { name: "編輯獎池" }).click();
  await expectPoolFrame(editor, 2, "藍");
  await editor.getByLabel("獎項名稱").fill("改到一半");
  await page.getByRole("article", { name: "甲池" }).getByRole("button", { name: "刪除獎池" }).click();
  await expectPoolFrame(editor, 1, "黃");
  await expect(editor.getByLabel("獎項名稱")).toHaveValue("改到一半");
  await expectNoSideScroll(page);
});

test("獎池模板與舊答案模板自由搭配，跨尺寸原值保留且修正後才可開局", async ({ page, browser }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    const key = "dududuck-bingo:templates";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([{ name: "舊答案模板", settings: {
      boardSize: 4, winningLines: 1, callMode: "random", placementQuota: 0,
      answers: Array.from({ length: 16 }, (_, index) => `答案 ${index + 1}`),
    } }]));
  });
  await page.goto("/");
  await signInHost(page);
  await page.getByRole("button", { name: "新增獎池模板", exact: true }).click();
  await page.getByLabel("獎池模板名稱").fill("五乘五獎池");
  const template = page.getByRole("form", { name: "模板獎池設定" });
  await expect(template.getByRole("button", { name: "公布獎池" })).toBeHidden();
  await template.getByLabel("獎池名稱").fill("高分池");
  await template.getByLabel("獎項名稱").fill("大獎");
  await template.getByLabel("比較符號").selectOption("=");
  await template.getByLabel("最終連線數").fill("12");
  await page.getByRole("button", { name: "儲存獎池模板" }).click();
  await expect(page.getByText("獎池模板已儲存。", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByLabel("開房模板", { exact: true }).selectOption({ label: "舊答案模板" });
  await page.getByLabel("開房獎池模板").selectOption({ label: "五乘五獎池" });
  await page.getByRole("button", { name: "建立房間", exact: true }).click();
  const article = page.getByRole("article", { name: "高分池" });
  await expect(article).toContainText("最終連線數 = 12");
  await expect(article).toContainText("0 到 10");
  await expect(page.locator(".lottery-winners")).toHaveCount(0);
  const player = await browser.newPage(devices["Pixel 7"]);
  try {
    await player.goto(page.url());
    await player.getByLabel("暱稱").fill("阿寶");
    await player.getByRole("button", { name: "加入房間" }).click();
    await page.getByRole("button", { name: "開放填格" }).click();
    for (let position = 1; position <= 16; position += 1) await placeAnswer(player, position, `答案 ${position}`);
    await expect(page.getByRole("button", { name: "開始遊戲", exact: true })).toBeDisabled();
    await article.getByRole("button", { name: "編輯獎池" }).click();
    const editor = page.getByRole("form", { name: "獎池設定" });
    await expect(editor.getByLabel("最終連線數")).toHaveValue("12");
    await editor.getByLabel("最終連線數").fill("10");
    await editor.getByLabel("比較符號").selectOption(">");
    await editor.getByRole("button", { name: "公布獎池" }).click();
    await expect(editor).toContainText("條件不可能成立");
    await editor.getByLabel("最終連線數").fill("0");
    await editor.getByLabel("比較符號").selectOption("<");
    await editor.getByRole("button", { name: "公布獎池" }).click();
    await expect(editor).toContainText("條件不可能成立");
    await editor.getByLabel("比較符號").selectOption(">=");
    await editor.getByRole("button", { name: "公布獎池" }).click();
    await expect(page.getByRole("button", { name: "開始遊戲", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await expect(player.getByRole("article", { name: "高分池" })).toContainText("最終連線數 >= 0");
  } finally { await player.close(); }
});

for (const mode of ["僅有結果", "僅有未抽", "結果及未抽"]) {
  for (const action of ["準備下一局", "關閉房間"]) {
    test(`${mode}時${action}合計提醒兩次，任一次取消不改資料`, async ({ page, request }) => {
      test.setTimeout(60_000);
      const pools = [pool("one", [{}], "第一池")];
      if (mode === "結果及未抽") pools.push(pool("two", [{}], "未抽池"));
      const stored = await seedFinished(page, request, pools, [0]);
      if (mode !== "僅有未抽") await draw(page, "第一池");
      const previous = await stored.get();
      let dialog = await leaveFirst(page, action);
      await expect(dialog).toContainText("請確認發獎完成");
      if (mode === "結果及未抽") { await expect(dialog).toContainText("玩家1"); await expect(dialog).toContainText("未抽池"); }
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      expect(await stored.get()).toEqual(previous);
      dialog = await leaveFirst(page, action);
      await dialog.getByRole("button", { name: "已確認，繼續" }).click();
      const last = page.getByRole("dialog", { name: "最後確認" });
      await expect(last).toContainText("無法恢復");
      await last.getByRole("button", { name: "取消", exact: true }).click();
      expect(await stored.get()).toEqual(previous);
      dialog = await leaveFirst(page, action);
      await dialog.getByRole("button", { name: "已確認，繼續" }).click();
      await last.getByRole("button", { name: action === "關閉房間" ? "確認關房" : "確認準備下一局" }).click();
      if (action === "關閉房間") {
        await expect(page.getByRole("heading", { name: "房間已關閉" })).toBeVisible();
        expect(await stored.get()).toEqual({ closed: true });
      } else {
        await expect(page.getByRole("button", { name: "開放填格" })).toBeVisible();
        const next = await stored.get();
        expect(next.setup.boardRevision).toBe(1);
        expect(next.prizePools).toEqual(previous.prizePools);
        expect(next.lotteryResults).toBeUndefined();
        await expect(page.getByRole("button", { name: "編輯獎池" })).toHaveCount(pools.length);
      }
    });
  }
}

for (const action of ["準備下一局", "關閉房間"]) {
  test(`抽獎送出前遇到${action}，延遲的舊局請求不公布結果`, async ({ page, request }) => {
    const stored = await seedFinished(page, request, [pool("delayed", [{}], "延遲池")], [0]);
    let held;
    await page.route("**/rooms/*.json?*", async (route) => {
      if (route.request().method() === "PATCH" && route.request().postData()?.includes("lotteryResults/delayed")) held = route;
      else await route.continue();
    });
    await page.getByRole("button", { name: "抽出整池" }).click();
    await expect.poll(() => Boolean(held)).toBe(true);
    const first = await leaveFirst(page, action);
    await first.getByRole("button", { name: "已確認，繼續" }).click();
    await page.getByRole("dialog", { name: "最後確認" }).getByRole("button", {
      name: action === "關閉房間" ? "確認關房" : "確認準備下一局",
    }).click();
    if (action === "關閉房間") await expect(page.getByRole("heading", { name: "房間已關閉" })).toBeVisible();
    else await expect(page.getByRole("button", { name: "開放填格" })).toBeVisible();
    const response = page.waitForResponse((response) => response.request() === held.request());
    await held.continue();
    expect((await response).status()).toBe(401);
    const current = await stored.get();
    if (action === "關閉房間") expect(current).toEqual({ closed: true });
    else { expect(current.setup.boardRevision).toBe(1); expect(current.lotteryResults).toBeUndefined(); }
    await expect(page.locator(".lottery-winners")).toHaveCount(0);
  });
}
