import { devices, expect, test } from "@playwright/test";
import { openRoom } from "./room-helpers.js";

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

// 計算頁面上出現過幾次彩炮元素。
async function countBursts(page) {
  await page.addInitScript(() => {
    window.__bursts = 0;
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node.classList?.contains("confetti-burst")) window.__bursts += 1;
    }).observe(document, { childList: true, subtree: true });
  });
}
const bursts = (page) => page.evaluate(() => window.__bursts);

async function seedFinished(page, request, pools, scores = [2, 3]) {
  await openRoom(page);
  const stored = storedRoom(request, page.url());
  const players = scores.map((total, index) => ({ uid: `player-${index}`, nickname: `玩家${index + 1}`, total }));
  const cells = Object.fromEntries(Array.from({ length: 16 }, (_, index) => [String(index), String(index)]));
  expect((await stored.patch({
    setup: { phase: "playing", boardSize: 4, winningLines: 1, callMode: "random", hostParticipates: false,
      placementQuota: 0, boardRevision: 0, roundNumber: 1, startingPlayerUid: players[0].uid, hostActivity: Date.now() },
    answers: Array.from({ length: 16 }, (_, index) => `答案 ${index + 1}`),
    members: Object.fromEntries(players.map(({ uid, nickname }, index) => [uid, { nickname, joinedAt: index + 1 }])),
    boards: { [players[0].uid]: { revision: 0, cells, answerCells: cells } },
    finish: { revision: 0, sequence: 0, reason: "host", totals: Object.fromEntries(players.map(({ uid, total }) => [uid, total])) },
    prizePools: Object.fromEntries(pools.map((value, order) => [value.id, { ...value, order }])),
  })).ok()).toBeTruthy();
  await expect(page.getByRole("heading", { name: "遊戲已結束" })).toBeVisible();
  return stored;
}

async function join(browser, url, nickname) {
  const page = await browser.newPage(devices["Pixel 7"]);
  await countBursts(page);
  await page.goto(url);
  await page.getByLabel("暱稱").fill(nickname);
  await page.getByRole("button", { name: "加入房間" }).click();
  return page;
}

async function draw(page, name) {
  const article = page.getByRole("article", { name, exact: true });
  await article.getByRole("button", { name: "抽出整池" }).click();
  await expect(article).toContainText("已抽獎，結果已保存。");
  return article;
}

test("結果保存後房主與在房旁觀者各一次彩炮，部分缺額照播；重整與晚入房不補播且不擋操作", async ({ page, browser, request }) => {
  await countBursts(page);
  const stored = await seedFinished(page, request, [pool("main", [{ quantity: 3 }], "主獎池")], [0, 1]);
  const early = await join(browser, page.url(), "旁觀者甲");
  try {
    await expect(early.getByRole("article", { name: "主獎池" })).toBeVisible();
    expect(await bursts(page)).toBe(0);
    await draw(page, "主獎池");
    await expect(page.getByRole("article", { name: "主獎池" })).toContainText("缺額");
    await expect(early.getByRole("article", { name: "主獎池" })).toContainText("已抽獎，結果已保存。");
    await expect.poll(() => bursts(page)).toBe(1);
    await expect.poll(() => bursts(early)).toBe(1);
    await expect(page.locator(".confetti-burst")).toHaveCSS("pointer-events", "none");
    await expect(page.locator(".lottery-winners")).toBeVisible();
    await expect(page.locator(".confetti-burst")).toHaveCount(0, { timeout: 6000 });
    // 重複資料：寫入同一份結果不重播。
    await stored.patch({ "lotteryResults/main/prizes/0/shortage": (await stored.get("lotteryResults/main/prizes/0/shortage")) });
    await page.waitForTimeout(500);
    expect(await bursts(page)).toBe(1);
    expect(await bursts(early)).toBe(1);
    // 重新整理與晚入房只顯示名單。
    await page.reload();
    await countBursts(page);
    await expect(page.getByRole("article", { name: "主獎池" })).toContainText("已抽獎，結果已保存。");
    const late = await join(browser, page.url(), "旁觀者乙");
    try {
      await expect(late.getByRole("article", { name: "主獎池" })).toContainText("已抽獎，結果已保存。");
      await page.waitForTimeout(500);
      expect(await bursts(page)).toBe(0);
      expect(await bursts(late)).toBe(0);
    } finally { await late.close(); }
  } finally { await early.close(); }
});

test("整池無人中獎或抽獎失敗或只公布規則時不噴彩炮", async ({ page, request }) => {
  await countBursts(page);
  await seedFinished(page, request, [
    pool("none", [{ operator: "=", value: 10 }], "無人池"),
    pool("fail", [{ quantity: 1 }], "失敗池"),
  ], [0, 1]);
  await draw(page, "無人池");
  await expect(page.getByRole("article", { name: "無人池" })).toContainText("中獎 0 人：無；缺額 1 人");
  await page.route("**/rooms/*.json?*", async (route) => {
    if (route.request().method() === "PATCH" && route.request().postData()?.includes("lotteryResults/fail")) await route.abort("failed");
    else await route.continue();
  });
  await page.getByRole("article", { name: "失敗池", exact: true }).getByRole("button", { name: "抽出整池" }).click();
  await expect(page.locator(".lottery-feedback")).toContainText("未能確認抽獎完成");
  await page.waitForTimeout(500);
  expect(await bursts(page)).toBe(0);
});

test("公布加碼獎池規則不噴彩炮", async ({ page, request }) => {
  await countBursts(page);
  await seedFinished(page, request, [pool("main", [{ quantity: 1 }], "主獎池")]);
  await page.getByRole("button", { name: "新增加碼獎池" }).click();
  const editor = page.getByRole("form", { name: "獎池設定" });
  await editor.getByLabel("獎池名稱").fill("加碼");
  await editor.getByLabel("獎項名稱").fill("禮物");
  await editor.getByRole("button", { name: "公布獎池" }).click();
  await expect(page.getByRole("article", { name: "加碼", exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await bursts(page)).toBe(0);
});

test("減少動態效果時不播放彩炮，名單仍可讀", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await countBursts(page);
  await seedFinished(page, request, [pool("main", [{ quantity: 1 }], "主獎池")]);
  const article = await draw(page, "主獎池");
  await expect(article.locator(".lottery-winners")).toContainText("中獎 1 人");
  await page.waitForTimeout(500);
  expect(await bursts(page)).toBe(0);
});

test("下一局新抽獎可再播一次，不帶入舊局已播放狀態", async ({ page, request }) => {
  await countBursts(page);
  const stored = await seedFinished(page, request, [pool("main", [{ quantity: 1 }], "主獎池")]);
  await draw(page, "主獎池");
  await expect.poll(() => bursts(page)).toBe(1);
  await stored.patch({
    "setup/boardRevision": 1, "setup/roundNumber": 2,
    finish: { revision: 1, sequence: 0, reason: "host", totals: { "player-0": 2, "player-1": 3 } },
    "boards/player-0/revision": 1, lotteryResults: null,
  });
  await expect(page.getByRole("article", { name: "主獎池" }).getByRole("button", { name: "抽出整池" })).toBeVisible();
  expect(await bursts(page)).toBe(1);
  await page.getByRole("button", { name: "抽出整池" }).click();
  await expect(page.getByRole("article", { name: "主獎池", exact: true })).toContainText("已抽獎，結果已保存。");
  await expect.poll(() => bursts(page)).toBe(2);
});

// 回報彩炮畫布上半部的左右兩側是否畫得到碎片。
function paintedUpperHalf(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas.confetti-burst");
    const sides = { left: false, right: false };
    if (!canvas) return sides;
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, Math.floor(canvas.height / 2));
    for (let index = 3; index < data.length; index += 4) {
      if (data[index] > 128) sides[((index - 3) / 4) % canvas.width < canvas.width / 2 ? "left" : "right"] = true;
    }
    return sides;
  });
}

test("彩炮由左右兩側往上噴，畫面上半部看得到碎片，約四秒後清除", async ({ page, request }) => {
  await seedFinished(page, request, [pool("main", [{ quantity: 1 }], "主獎池")]);
  await draw(page, "主獎池");
  await expect.poll(() => paintedUpperHalf(page), { intervals: [100] }).toEqual({ left: true, right: true });
  await page.waitForTimeout(2000);
  await expect(page.locator(".confetti-burst")).toHaveCount(1);
  await expect(page.locator(".confetti-burst")).toHaveCount(0, { timeout: 4000 });
});
