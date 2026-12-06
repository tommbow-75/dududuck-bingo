import { expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";

test("玩家與旁觀者的遊戲設定預設折疊，可展開查看；展開後收到叫號仍保持展開", async ({ page, browser }) => {
  test.setTimeout(60_000);
  const guest = await arrangeRoom(page, browser, { answerCount: 17, winningLines: 2 });

  try {
    const settings = guest.getByRole("region", { name: "遊戲設定" });
    const toggle = settings.getByText("遊戲設定", { exact: true });
    const rule = settings.getByText("勝利門檻 2 條");
    const answers = settings.getByRole("list", { name: "已確定的答案清單" });

    await expect(rule).toHaveCount(1);
    await expect(rule).toBeHidden();
    await expect(answers).toBeHidden();
    await expect(settings.getByRole("button", { name: "開放填格" })).toHaveCount(0);

    await toggle.click();
    await expect(rule).toBeVisible();
    await expect(answers.getByRole("listitem")).toHaveCount(17);
    await expect(settings.getByRole("button", { name: "儲存設定" })).toHaveCount(0);
    await toggle.click();
    await expect(rule).toBeHidden();
    await toggle.click();
    await expect(rule).toBeVisible();

    await page.getByRole("checkbox", { name: "房主也參賽" }).check();
    for (let index = 1; index <= 16; index += 1) await placeAnswer(page, index, `答案 ${index}`);
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.getByRole("button", { name: "只讓已填完的人參賽" }).click();
    await expect(guest.getByText("你正在旁觀本局。")).toBeVisible();
    await expect(rule).toBeVisible();

    await page.getByRole("button", { name: "下一個", exact: true }).click();
    await expect(guest.getByText(/目前叫號：/)).toBeVisible();
    await expect(rule).toBeVisible();
    await expect(answers).toBeVisible();

    await guest.reload();
    await expect(rule).toHaveCount(1);
    await expect(rule).toBeHidden();
  } finally {
    await guest.close();
  }
});
