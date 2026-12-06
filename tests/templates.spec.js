import { devices, expect, test } from "@playwright/test";
import { fillAnswers, signInHost, expandSettings } from "./room-helpers.js";

test("本機模板可重開後套用，且房主可在開放填格前調整", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "新增模板", exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "新增模板", exact: true }).click();
  const editor = page.getByRole("form", { name: "新增遊戲模板" });
  const preparedAnswers = Array.from({ length: 25 }, (_, index) => `範本答案 ${index + 1}`).join("\n");
  await editor.getByLabel("模板名稱").fill("週末聚會");
  await editor.getByLabel("棋盤尺寸").selectOption("5");
  await editor.getByLabel("勝利門檻").fill("3");
  await editor.getByLabel("叫號模式").selectOption("manual");
  await editor.getByLabel("啟用取名次").check();
  await editor.getByLabel("取名人數").fill("6");
  await fillAnswers(editor, preparedAnswers);
  await editor.getByRole("button", { name: "儲存模板" }).click();
  await expect(page.getByRole("option", { name: "週末聚會" })).toHaveCount(1);

  await page.reload();
  await signInHost(page);
  await page.getByLabel("開房模板").selectOption({ label: "週末聚會" });
  await page.getByRole("button", { name: "建立房間", exact: true }).click();
  const roomLink = page.getByRole("link", { name: "房間加入網址" });
  await expect(roomLink).toHaveAttribute("href", /\?room=[^&]+$/);
  await page.reload();
  const settings = page.getByRole("region", { name: "遊戲設定" });
  await expect(settings.getByLabel("棋盤尺寸")).toHaveValue("5");
  await expect(settings.getByLabel("勝利門檻")).toHaveValue("3");
  await expect(settings.getByLabel("叫號模式")).toHaveValue("manual");
  await expect(settings.getByLabel("啟用取名次")).toBeChecked();
  await expect(settings.getByLabel("取名人數")).toHaveValue("6");
  const roomAnswers = settings.getByRole("group", { name: "答案清單", exact: true });
  await expect.poll(() => roomAnswers.getByRole("textbox").evaluateAll(
    (inputs) => inputs.map(({ value }) => value),
  )).toEqual([...preparedAnswers.split("\n"), ""]);

  const guest = await browser.newPage(devices["Pixel 7"]);
  try {
    await guest.goto(await roomLink.getAttribute("href"));
    await guest.getByLabel("暱稱").fill("小晴");
    await guest.getByRole("button", { name: "加入房間" }).click();
    const publishedAnswers = guest.getByRole("list", { name: "已確定的答案清單" });
    await expandSettings(guest);
    await expect(guest.getByText("房主正在準備遊戲。")).toBeVisible();
    await expect(publishedAnswers).toBeHidden();

    await settings.getByLabel("勝利門檻").fill("2");
    await settings.getByLabel("取名人數").fill("7");
    await fillAnswers(settings, preparedAnswers.replace("範本答案 25", "本局限定答案"));
    await settings.getByRole("button", { name: "開放填格" }).click();

    await expect(guest.getByText("勝利門檻 2 條")).toBeVisible();
    await expect(guest.getByText("取 7 名", { exact: true })).toBeVisible();
    await expect(publishedAnswers.getByRole("listitem")).toHaveCount(25);
    await expect(publishedAnswers).toContainText("本局限定答案");
  } finally {
    await guest.close();
  }
});

test("同瀏覽器的兩個分頁各自儲存模板時會保留兩份", async ({ page, context }) => {
  const second = await context.newPage();
  try {
    await Promise.all([page.goto("/"), second.goto("/")]);
    for (const tab of [page, second]) {
      await tab.getByRole("button", { name: "新增模板" }).click();
      await fillAnswers(tab,
        Array.from({ length: 16 }, (_, index) => `答案 ${index + 1}`).join("\n"),
      );
    }

    for (const [tab, name] of [[page, "週五聚會"], [second, "週六聚會"]]) {
      await tab.getByLabel("模板名稱", { exact: true }).fill(name);
      await tab.getByRole("button", { name: "儲存模板" }).click();
      await expect(tab.getByRole("option", { name })).toHaveCount(1);
    }
    await page.reload();
    await expect(page.getByRole("option", { name: "週五聚會" })).toHaveCount(1);
    await expect(page.getByRole("option", { name: "週六聚會" })).toHaveCount(1);
  } finally {
    await second.close();
  }
});
