import { devices, expect, test } from "@playwright/test";
import { fillAnswers, openRoom, expandSettings } from "./room-helpers.js";

test("房主開放填格後，玩家看到已鎖定的答案清單和勝利門檻", async ({ page, browser }) => {
  const roomLink = await openRoom(page);
  const guest = await browser.newPage(devices["Pixel 7"]);

  try {
    await guest.goto(await roomLink.getAttribute("href"));
    await guest.getByLabel("暱稱").fill("阿寶");
    await guest.getByRole("button", { name: "加入房間" }).click();

    await page.getByLabel("棋盤尺寸").selectOption("4");
    await page.getByLabel("勝利門檻").fill("3");
    await fillAnswers(page,
      Array.from({ length: 16 }, (_, index) => `答案 ${index + 1}`).join("\n"),
    );
    await page.getByRole("button", { name: "儲存設定" }).click();

    await expandSettings(guest);
    await expect(guest.getByText("勝利門檻 3 條")).toBeVisible();
    await expect(guest.getByRole("list", { name: "已確定的答案清單" })).toBeHidden();

    await page.getByRole("button", { name: "開放填格" }).click();
    const answers = guest.getByRole("list", { name: "已確定的答案清單" });
    await expect(answers.getByRole("listitem")).toHaveCount(16);
    await expect(page.getByRole("group", { name: "答案清單", exact: true })).toBeHidden();
    await expect(guest.getByRole("button", { name: "開放填格" })).toBeHidden();
  } finally {
    await guest.close();
  }
});

test("兩種棋盤只接受足夠的不同答案及合法的勝利門檻", async ({ page }) => {
  await openRoom(page);
  const size = page.getByLabel("棋盤尺寸");
  const target = page.getByLabel("勝利門檻", { exact: true });
  const open = page.getByRole("button", { name: "開放填格" });
  const answerLines = (count) => Array.from(
    { length: count },
    (_, index) => `選項 ${index + 1}`,
  ).join("\n");

  await fillAnswers(page, answerLines(15));
  await open.click();
  await expect(page.getByText("至少需要 16 個不同答案。")).toBeVisible();

  await fillAnswers(page, `${answerLines(15)}\n選項 1`);
  await open.click();
  await expect(page.getByText("請移除重複的答案。")).toBeVisible();

  await fillAnswers(page, answerLines(16));
  await target.fill("11");
  await open.click();
  await expect(page.getByText("勝利門檻請填 1 到 10 條的整數。")).toBeVisible();

  await size.selectOption("5");
  await target.fill("13");
  await open.click();
  await expect(page.getByText("勝利門檻請填 1 到 12 條的整數。")).toBeVisible();

  await target.fill("12");
  await fillAnswers(page, answerLines(24));
  await open.click();
  await expect(page.getByText("至少需要 25 個不同答案。")).toBeVisible();

  await fillAnswers(page, answerLines(26));
  await open.click();
  await expect(page.getByText("勝利門檻 12 條")).toBeVisible();
  await expect(page.getByRole("list", { name: "已確定的答案清單" })
    .getByRole("listitem")).toHaveCount(26);
});
