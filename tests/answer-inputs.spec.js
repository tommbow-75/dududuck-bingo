import { expect, test } from "@playwright/test";
import { openRoom, signInHost } from "./room-helpers.js";

test("房內設定逐框輸入：Enter 只跳欄不提交，空白框不計入答案數", async ({ page }) => {
  await openRoom(page);
  const settings = page.getByRole("region", { name: "遊戲設定" });
  const answers = settings.getByRole("group", { name: "答案清單", exact: true });
  const first = answers.getByRole("textbox", { name: "答案 1", exact: true });
  await first.fill("房內答案");
  await expect(answers.getByRole("textbox")).toHaveCount(2);
  await first.press("Enter");
  await expect(answers.getByRole("textbox", { name: "答案 2", exact: true })).toBeFocused();
  await settings.getByRole("button", { name: "開放填格" }).click();
  await expect(page.getByText("至少需要 16 個不同答案。")).toBeVisible();
  await expect(answers).toBeVisible();
});

test("答案逐框輸入會自動增加下一框，保留焦點並可跳欄與刪改", async ({ page }) => {
  await page.goto("/");
  await signInHost(page);
  await page.getByRole("button", { name: "新增模板", exact: true }).click();
  const editor = page.getByRole("form", { name: "新增遊戲模板" });
  const answers = editor.getByRole("group", { name: "答案清單", exact: true });
  const first = answers.getByRole("textbox", { name: "答案 1", exact: true });
  await expect(answers.getByRole("textbox")).toHaveCount(1);
  await first.fill("第一個答案");
  await expect(answers.getByRole("textbox")).toHaveCount(2);
  await expect(first).toBeFocused();
  await first.press("Enter");
  const second = answers.getByRole("textbox", { name: "答案 2", exact: true });
  await expect(second).toBeFocused();
  await second.fill("第二個答案");
  await expect(answers.getByRole("textbox")).toHaveCount(3);
  await second.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(second).toBeFocused();
  await expect(editor).toBeVisible();
  await first.fill("修改後答案");
  await answers.getByRole("button", { name: "刪除答案 2", exact: true }).click();
  await expect(answers.getByRole("textbox")).toHaveCount(2);
  await expect(first).toHaveValue("修改後答案");
  await expect(answers.getByRole("textbox", { name: "答案 2", exact: true })).toHaveValue("");
});

test("舊答案模板可逐框載入、修改保存並開放填格", async ({ page }) => {
  const previousAnswers = Array.from({ length: 16 }, (_, index) => `舊答案 ${index + 1}`);
  await page.goto("/");
  await page.evaluate((answers) => {
    localStorage.setItem("dududuck-bingo:templates", JSON.stringify([{
      name: "舊活動",
      settings: { boardSize: 4, winningLines: 1, callMode: "random", placementQuota: 0, answers },
    }]));
  }, previousAnswers);
  await page.reload();
  await signInHost(page);
  await page.getByLabel("開房模板", { exact: true }).selectOption({ label: "舊活動" });
  await page.getByRole("button", { name: "建立房間", exact: true }).click();
  const answers = page.getByRole("group", { name: "答案清單", exact: true });
  await expect.poll(() => answers.getByRole("textbox").evaluateAll(
    (inputs) => inputs.map(({ value }) => value),
  )).toEqual([...previousAnswers, ""]);
  await answers.getByRole("textbox", { name: "答案 1", exact: true }).fill("  本局新答案  ");
  await page.getByRole("button", { name: "儲存設定", exact: true }).click();
  await expect(page.getByText("設定已儲存。", { exact: true })).toBeVisible();
  await page.reload();
  await expect(answers.getByRole("textbox", { name: "答案 1", exact: true })).toHaveValue("本局新答案");
  await page.getByRole("button", { name: "開放填格", exact: true }).click();
  const published = page.getByRole("list", { name: "已確定的答案清單", exact: true });
  await expect(published.getByRole("listitem")).toHaveText(["本局新答案", ...previousAnswers.slice(1)]);
  await expect(answers).toBeHidden();
});
