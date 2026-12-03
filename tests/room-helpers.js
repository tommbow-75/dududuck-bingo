import { devices, expect } from "@playwright/test";

export async function openRoom(page) {
  await page.goto("/");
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
  await page.getByLabel("答案清單", { exact: true }).fill(
    Array.from({ length: answerCount }, (_, index) => `答案 ${index + 1}`).join("\n"),
  );
  await page.getByRole("button", { name: "開放填格" }).click();
  return player;
}

export async function placeAnswer(page, position, answer) {
  await page.getByRole("button", { name: new RegExp(`^第 ${position} 格`) }).click();
  await page.getByLabel("選擇答案", { exact: true }).selectOption({ label: answer });
  await expect(page.getByRole("button", { name: `第 ${position} 格：${answer}` })).toBeVisible();
}
