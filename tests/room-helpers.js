import { devices, expect } from "@playwright/test";
import { signInApprovedHost } from "./firebase-helpers.js";

export async function signInHost(page, approved = true, existing) {
  const account = existing ?? await signInApprovedHost(page.request, approved);
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: /Google 登入房主|切換房主帳號/ }).click();
  const popup = await popupPromise;
  await popup.waitForLoadState("load");
  await popup.getByText(account.email, { exact: true }).click();
  await expect(page.locator(".host-identity")).toContainText(account.localId, { timeout: 20_000 });
  return account;
}

export async function openRoom(page) {
  await page.goto("/");
  await signInHost(page);
  await page.getByRole("button", { name: "建立房間" }).click();

  const roomLink = page.getByRole("link", { name: "房間加入網址" });
  await expect(roomLink).toHaveAttribute("href", /\?room=[^&]+$/);
  return roomLink;
}

export async function arrangeRoom(page, browser, { boardSize = 4, answerCount = 25, winningLines = 1, placementQuota = 0, playerContext } = {}) {
  const roomLink = await openRoom(page);
  const player = playerContext ? await playerContext.newPage() : await browser.newPage(devices["Pixel 7"]);
  await player.goto(await roomLink.getAttribute("href"));
  await player.getByLabel("暱稱").fill("阿寶");
  await player.getByRole("button", { name: "加入房間" }).click();

  await page.getByLabel("棋盤尺寸").selectOption(String(boardSize));
  await page.getByLabel("勝利門檻", { exact: true }).fill(String(winningLines));
  if (placementQuota > 0) {
    await page.getByRole("checkbox", { name: "啟用取名次" }).check();
    await page.getByRole("spinbutton", { name: "取名人數" }).fill(String(placementQuota));
  }
  await fillAnswers(page,
    Array.from({ length: answerCount }, (_, index) => `答案 ${index + 1}`).join("\n"),
  );
  await page.getByRole("button", { name: "開放填格" }).click();
  return player;
}

// D64 選定的三種獎池顏色：[底色, 框色]。
const poolTones = {
  黃: ["rgb(61, 58, 31)", "rgb(246, 207, 102)"],
  藍: ["rgb(31, 58, 74)", "rgb(124, 196, 232)"],
  紅: ["rgb(71, 42, 53)", "rgb(240, 154, 181)"],
};

export async function expectPoolFrame(pool, number, tone) {
  const [fill, edge] = poolTones[tone];
  await expect(pool.getByText(`第 ${number} 獎池`, { exact: true })).toBeVisible();
  await expect(pool).toHaveCSS("background-color", fill);
  await expect(pool).toHaveCSS("border-top-color", edge);
  await expect(pool).toHaveCSS("border-top-width", "2px");
}

export async function expectPoolFrames(pools, tones) {
  await expect(pools).toHaveCount(tones.length);
  for (const [index, tone] of tones.entries()) await expectPoolFrame(pools.nth(index), index + 1, tone);
}

export async function expectNoSideScroll(page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(page.viewportSize().width);
}

export async function fillAnswers(scope, values) {
  const answers = Array.isArray(values) ? values : values.split(/\r?\n/);
  const editor = scope.getByRole("group", { name: "答案清單", exact: true });
  const inputs = editor.getByRole("textbox");
  for (const [index, answer] of answers.entries()) await inputs.nth(index).fill(answer);
  while (await inputs.count() > answers.length + 1) {
    await editor.getByRole("button", { name: `刪除答案 ${answers.length + 1}`, exact: true }).click();
  }
  await inputs.nth(answers.length).fill("");
}

export async function placeAnswer(page, position, answer) {
  await page.getByRole("button", { name: new RegExp(`^第 ${position} 格`) }).click();
  await page.getByLabel("選擇答案", { exact: true }).selectOption({ label: answer });
  await expect(page.getByRole("button", { name: `第 ${position} 格：${answer}` })).toBeVisible();
}

export async function expandSettings(page) {
  const details = page.locator(".setup-collapse");
  await expect(details).toBeVisible();
  if (!(await details.evaluate((element) => element.open))) await details.locator("summary").click();
}
