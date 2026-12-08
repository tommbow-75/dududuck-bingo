import { devices, expect, test } from "@playwright/test";
import { fillAnswers, signInHost, expandSettings, expectNoSideScroll, expectPoolFrames } from "./room-helpers.js";
import { signIn, signInApprovedHost } from "./firebase-helpers.js";

async function openHome(page, account) {
  await page.goto("/");
  return signInHost(page, true, account);
}

// 另一個瀏覽器工作階段，代表房主改天換手機或網站資料被清掉。
async function otherDevice(browser, account) {
  const page = await browser.newPage(devices["Pixel 7"]);
  await openHome(page, account);
  return page;
}

async function saveAnswerTemplate(page, name, count = 16) {
  await page.getByRole("button", { name: "新增模板", exact: true }).click();
  const editor = page.getByRole("form", { name: "新增遊戲模板" });
  await editor.getByLabel("模板名稱").fill(name);
  await fillAnswers(editor, Array.from({ length: count }, (_, index) => `答案 ${index + 1}`));
  await editor.getByRole("button", { name: "儲存模板" }).click();
  await expect(page.getByText("模板已儲存。", { exact: true })).toBeVisible();
}

test("房主換瀏覽器登入同一帳號仍可套用模板，且可在開放填格前調整", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const account = await openHome(page);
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
  await expect(page.getByText("模板已儲存。", { exact: true })).toBeVisible();

  const later = await otherDevice(browser, account);
  const guest = await browser.newPage(devices["Pixel 7"]);
  try {
    await later.getByLabel("開房模板").selectOption({ label: "週末聚會" });
    await later.getByRole("button", { name: "建立房間", exact: true }).click();
    const roomLink = later.getByRole("link", { name: "房間加入網址" });
    await expect(roomLink).toHaveAttribute("href", /\?room=[^&]+$/);
    await later.reload();
    const settings = later.getByRole("region", { name: "遊戲設定" });
    await expect(settings.getByLabel("棋盤尺寸")).toHaveValue("5");
    await expect(settings.getByLabel("勝利門檻")).toHaveValue("3");
    await expect(settings.getByLabel("叫號模式")).toHaveValue("manual");
    await expect(settings.getByLabel("啟用取名次")).toBeChecked();
    await expect(settings.getByLabel("取名人數")).toHaveValue("6");
    const roomAnswers = settings.getByRole("group", { name: "答案清單", exact: true });
    await expect.poll(() => roomAnswers.getByRole("textbox").evaluateAll(
      (inputs) => inputs.map(({ value }) => value),
    )).toEqual([...preparedAnswers.split("\n"), ""]);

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
    await later.close();
  }
});

test("獎池模板換瀏覽器登入同一帳號仍可套用", async ({ page, browser }) => {
  const account = await openHome(page);
  await page.getByRole("button", { name: "新增獎池模板", exact: true }).click();
  await page.getByLabel("獎池模板名稱").fill("尾牙獎池");
  const editor = page.getByRole("form", { name: "模板獎池設定" });
  await editor.getByLabel("獎池名稱").fill("頭獎池");
  await editor.getByLabel("獎項名稱").fill("大獎");
  await page.getByRole("button", { name: "儲存獎池模板" }).click();
  await expect(page.getByText("獎池模板已儲存。", { exact: true })).toBeVisible();

  const later = await otherDevice(browser, account);
  try {
    await later.getByLabel("開房獎池模板").selectOption({ label: "尾牙獎池" });
    await later.getByRole("button", { name: "建立房間", exact: true }).click();
    await expect(later.getByRole("article", { name: "頭獎池" })).toContainText("大獎");
  } finally {
    await later.close();
  }
});

async function fillPool(form, name) {
  await form.getByLabel("獎池名稱").fill(name);
  await form.getByLabel("獎項名稱").fill(`${name}獎品`);
}

test("獎池模板草稿可直接刪除多加的獎池，存下的順序照畫面排列", async ({ page }) => {
  await openHome(page);
  await page.getByRole("button", { name: "新增獎池模板", exact: true }).click();
  await page.getByLabel("獎池模板名稱").fill("刪過的獎池");
  const pools = page.getByRole("form", { name: "模板獎池設定" });
  const remove = page.getByRole("button", { name: "刪除獎池", exact: true });
  const addPool = page.getByRole("button", { name: "再加一個獎池", exact: true });
  await expect(remove).toHaveCount(0);
  await fillPool(pools.nth(0), "甲池");
  await addPool.click();
  await expect(remove).toHaveCount(2);
  await addPool.click();
  await fillPool(pools.nth(2), "丙池");

  await pools.nth(1).getByRole("button", { name: "刪除獎池" }).click();
  await expect(pools).toHaveCount(2);
  await expect(pools.nth(0).getByLabel("獎池名稱")).toHaveValue("甲池");
  await expect(pools.nth(1).getByLabel("獎項名稱")).toHaveValue("丙池獎品");
  await addPool.click();
  await fillPool(pools.nth(2), "丁池");

  await page.getByRole("button", { name: "儲存獎池模板" }).click();
  await expect(page.getByText("獎池模板已儲存。", { exact: true })).toBeVisible();
  await page.getByLabel("開房獎池模板").selectOption({ label: "刪過的獎池" });
  await page.getByRole("button", { name: "建立房間", exact: true }).click();
  await expect(page.getByRole("article")).toHaveText([/甲池/, /丙池/, /丁池/]);
});

test("獎池模板草稿的獎池依序標號、三色輪流，刪除後依新順序重排", async ({ page }) => {
  await openHome(page);
  await page.getByRole("button", { name: "新增獎池模板", exact: true }).click();
  const pools = page.getByRole("form", { name: "模板獎池設定" });
  const addPool = page.getByRole("button", { name: "再加一個獎池", exact: true });
  for (let count = 1; count < 4; count += 1) await addPool.click();
  for (const [index, name] of ["甲池", "乙池", "丙池", "丁池"].entries()) await fillPool(pools.nth(index), name);
  await expectPoolFrames(pools, ["黃", "藍", "紅", "黃"]);

  await pools.nth(1).getByRole("button", { name: "刪除獎池" }).click();
  await expectPoolFrames(pools, ["黃", "藍", "紅"]);
  await expect(pools.nth(1).getByLabel("獎池名稱")).toHaveValue("丙池");
  await expectNoSideScroll(page);
});

test("取消編輯收合獎池模板編輯區並丟棄整份草稿", async ({ page }) => {
  await openHome(page);
  const open = page.getByRole("button", { name: "新增獎池模板", exact: true });
  const cancel = page.getByRole("button", { name: "取消編輯", exact: true });
  const name = page.getByLabel("獎池模板名稱");
  const pools = page.getByRole("form", { name: "模板獎池設定" });
  await open.click();
  await name.fill("不要的草稿");
  await fillPool(pools.nth(0), "甲池");
  await page.getByRole("button", { name: "再加一個獎池", exact: true }).click();
  await page.getByRole("button", { name: "儲存獎池模板" }).click();
  await expect(page.getByText("請輸入獎池名稱。")).toBeVisible();

  await cancel.click();
  await expect(name).toBeHidden();
  await expect(page.getByText("請輸入獎池名稱。")).toBeHidden();
  await open.click();
  await expect(name).toHaveValue("");
  await expect(pools).toHaveCount(1);
  await expect(pools.getByLabel("獎池名稱")).toHaveValue("");
  await expect(pools.getByLabel("獎項名稱")).toHaveValue("");
  await expect(page.getByLabel("開房獎池模板").getByRole("option")).toHaveText(["不套用獎池模板"]);
});

test("獎池模板儲存失敗時指出是第幾個獎池", async ({ page }) => {
  await openHome(page);
  await page.getByRole("button", { name: "新增獎池模板", exact: true }).click();
  await page.getByLabel("獎池模板名稱").fill("缺名稱");
  await fillPool(page.getByRole("form", { name: "模板獎池設定" }), "甲池");
  await page.getByRole("button", { name: "再加一個獎池", exact: true }).click();
  await page.getByRole("button", { name: "儲存獎池模板" }).click();
  await expect(page.locator(".prize-template-feedback")).toHaveText(
    "第 2 獎池：請輸入獎池名稱。 第 2 獎池：第 1 獎項請輸入名稱。",
  );});

test("答案模板確認後才刪除，刪除後同帳號的其他分頁與瀏覽器都看不到", async ({ page, context, browser }) => {
  const account = await openHome(page);
  await saveAnswerTemplate(page, "打錯的模板");
  const area = page.getByRole("group", { name: "答案模板", exact: true });
  const select = area.getByLabel("開房模板", { exact: true });
  const remove = area.getByRole("button", { name: "刪除模板", exact: true });
  const dialog = page.getByRole("dialog", { name: "刪除模板" });
  await select.selectOption("");
  await expect(remove).toBeDisabled();
  await select.selectOption({ label: "打錯的模板" });

  const second = await context.newPage();
  let later;
  try {
    await second.goto("/");
    await second.getByLabel("開房模板", { exact: true }).selectOption({ label: "打錯的模板" });

    await remove.click();
    await expect(dialog).toContainText("打錯的模板");
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(dialog).toBeHidden();
    await expect(select.getByRole("option")).toHaveText(["不套用模板", "打錯的模板"]);

    await remove.click();
    await dialog.getByRole("button", { name: "確認刪除" }).click();
    await expect(page.getByText("模板已刪除。", { exact: true })).toBeVisible();
    later = await otherDevice(browser, account);
    for (const device of [page, second, later]) {
      const deviceArea = device.getByRole("group", { name: "答案模板", exact: true });
      const options = deviceArea.getByLabel("開房模板", { exact: true });
      await expect(options.getByRole("option")).toHaveText(["不套用模板"]);
      await expect(options).toHaveValue("");
      await expect(deviceArea.getByRole("button", { name: "刪除模板", exact: true })).toBeDisabled();
      await expectNoSideScroll(device);
    }
  } finally {
    await second.close();
    await later?.close();
  }
});

async function savePrizeTemplate(page, name) {
  await page.getByRole("button", { name: "新增獎池模板", exact: true }).click();
  await page.getByLabel("獎池模板名稱").fill(name);
  await fillPool(page.getByRole("form", { name: "模板獎池設定" }), "甲池");
  await page.getByRole("button", { name: "儲存獎池模板" }).click();
  await expect(page.getByText("獎池模板已儲存。", { exact: true })).toBeVisible();
}

test("獎池模板確認後才刪除，另一瀏覽器也看不到，其他模板保留", async ({ page, browser }) => {
  const account = await openHome(page);
  await savePrizeTemplate(page, "留下的獎池");
  await savePrizeTemplate(page, "過期的獎池");
  const area = page.getByRole("group", { name: "獎池模板", exact: true });
  const select = area.getByLabel("開房獎池模板");
  const remove = area.getByRole("button", { name: "刪除模板", exact: true });
  const dialog = page.getByRole("dialog", { name: "刪除模板" });
  await select.selectOption("");
  await expect(remove).toBeDisabled();
  await select.selectOption({ label: "過期的獎池" });

  await remove.click();
  await expect(dialog).toContainText("過期的獎池");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(select.getByRole("option")).toHaveCount(3);

  await remove.click();
  await dialog.getByRole("button", { name: "確認刪除" }).click();
  await expect(page.getByText("獎池模板已刪除。", { exact: true })).toBeVisible();
  await expect(select).toHaveValue("");
  await expect(remove).toBeDisabled();
  const later = await otherDevice(browser, account);
  try {
    for (const device of [page, later]) {
      await expect(device.getByLabel("開房獎池模板").getByRole("option")).toHaveText(["不套用獎池模板", "留下的獎池"]);
    }
  } finally {
    await later.close();
  }
});

// 攔下 Realtime Database 連線，讓刪除模板的寫入像被伺服器拒絕；其他訊息照常轉送。
async function rejectTemplateDeletes(page) {
  const state = { rejecting: true };
  await page.routeWebSocket(/\/\.ws\?/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const request = state.rejecting && String(message).startsWith("{") ? JSON.parse(message).d : undefined;
      if (request?.a === "p" && request.b.d === null && request.b.p.startsWith("/hostTemplates/")) {
        socket.send(JSON.stringify({ t: "d", d: { r: request.r, b: { s: "permission_denied", d: "Permission denied" } } }));
      } else server.send(message);
    });
  });
  return state;
}

test("刪除模板失敗時顯示訊息，模板仍在且可再試一次", async ({ page }) => {
  const connection = await rejectTemplateDeletes(page);
  await openHome(page);
  await saveAnswerTemplate(page, "刪不掉的模板");
  const area = page.getByRole("group", { name: "答案模板", exact: true });
  const select = area.getByLabel("開房模板", { exact: true });
  const remove = area.getByRole("button", { name: "刪除模板", exact: true });
  const confirm = page.getByRole("dialog", { name: "刪除模板" }).getByRole("button", { name: "確認刪除" });

  await remove.click();
  await confirm.click();
  await expect(area.getByText("無法刪除模板，請確認連線後再試。", { exact: true })).toBeVisible();
  await expect(select.getByRole("option")).toHaveText(["不套用模板", "刪不掉的模板"]);
  await expect(select.locator("option:checked")).toHaveText("刪不掉的模板");

  connection.rejecting = false;
  await remove.click();
  await confirm.click();
  await expect(area.getByText("模板已刪除。", { exact: true })).toBeVisible();
  await expect(select.getByRole("option")).toHaveText(["不套用模板"]);
});

test("刪除模板不影響已用它開出的房間", async ({ page, context }) => {
  await openHome(page);
  await saveAnswerTemplate(page, "用過的模板");
  await savePrizeTemplate(page, "用過的獎池");
  const home = await context.newPage();
  try {
    await home.goto("/");
    await page.getByRole("button", { name: "建立房間", exact: true }).click();
    await expect(page.getByRole("article", { name: "甲池" })).toContainText("甲池獎品");

    for (const [group, name, done] of [["答案模板", "用過的模板", "模板已刪除。"], ["獎池模板", "用過的獎池", "獎池模板已刪除。"]]) {
      const area = home.getByRole("group", { name: group, exact: true });
      await area.getByRole("combobox").first().selectOption({ label: name });
      await area.getByRole("button", { name: "刪除模板", exact: true }).click();
      await home.getByRole("dialog", { name: "刪除模板" }).getByRole("button", { name: "確認刪除" }).click();
      await expect(area.getByText(done, { exact: true })).toBeVisible();
    }

    await page.reload();
    await expect(page.getByRole("article", { name: "甲池" })).toContainText("甲池獎品");
    const answers = page.getByRole("region", { name: "遊戲設定" })
      .getByRole("group", { name: "答案清單", exact: true }).getByRole("textbox");
    await expect(answers).toHaveCount(17);
    await expect(answers.nth(0)).toHaveValue("答案 1");
    await expect(answers.nth(15)).toHaveValue("答案 16");
  } finally {
    await home.close();
  }
});

test("同瀏覽器的兩個分頁各自儲存模板時會保留兩份", async ({ page, context }) => {
  await openHome(page);
  const second = await context.newPage();
  try {
    await second.goto("/");
    await saveAnswerTemplate(page, "週五聚會");
    await saveAnswerTemplate(second, "週六聚會");
    await page.reload();
    await expect(page.getByRole("option", { name: "週五聚會" })).toHaveCount(1);
    await expect(page.getByRole("option", { name: "週六聚會" })).toHaveCount(1);
  } finally {
    await second.close();
  }
});

test("原本存在瀏覽器的模板在房主登入後搬到帳號，只搬一次且同名不覆蓋", async ({ page, browser }) => {
  test.setTimeout(60_000);
  const account = await openHome(page);
  await saveAnswerTemplate(page, "週末聚會");

  const oldPhone = await browser.newPage(devices["Pixel 7"]);
  const later = await browser.newPage(devices["Pixel 7"]);
  try {
    await oldPhone.goto("/");
    await oldPhone.evaluate(() => {
      const settings = { boardSize: 4, winningLines: 1, callMode: "random", placementQuota: 0,
        answers: Array.from({ length: 16 }, (_, index) => `舊答案 ${index + 1}`) };
      localStorage.setItem("dududuck-bingo:templates", JSON.stringify([{ name: "最早的模板", settings }]));
      localStorage.setItem("dududuck-bingo:template:11111111-1111-4111-8111-111111111111",
        JSON.stringify({ name: "週末聚會", settings }));
      localStorage.setItem("dududuck-bingo:prize-template:22222222-2222-4222-8222-222222222222",
        JSON.stringify({ name: "舊獎池", prizePools: { p1: { id: "p1", name: "舊頭獎", order: 0, prizeCount: 1,
          prizes: [{ id: "a", order: 0, name: "禮物", quantity: 1, operator: ">=", value: 0 }] } } }));
    });
    await oldPhone.reload();
    await signInHost(oldPhone, true, account);
    await expect(oldPhone.getByRole("option", { name: "舊獎池" })).toHaveCount(1);
    await oldPhone.reload();

    await later.goto("/");
    await signInHost(later, true, account);
    for (const device of [oldPhone, later]) {
      const answers = device.getByLabel("開房模板", { exact: true }).getByRole("option");
      await expect(answers).toHaveCount(4);
      expect((await answers.allTextContents()).sort()).toEqual(
        ["不套用模板", "最早的模板", "週末聚會", "週末聚會（2）"].sort(),
      );
      await expect(device.getByLabel("開房獎池模板").getByRole("option")).toHaveText(["不套用獎池模板", "舊獎池"]);
    }
  } finally {
    await oldPhone.close();
    await later.close();
  }
});

test("未登入房主帳號時提示登入後才能使用模板", async ({ page }) => {
  await page.goto("/");
  const panel = page.getByRole("region", { name: "房主模板" });
  await expect(panel).toContainText("登入已核准的房主帳號後，即可使用模板。");
  await expect(panel.getByRole("button")).toHaveCount(0);
});

test("模板只有擁有它的已核准房主可以讀寫", async ({ request }) => {
  const [owner, other, unapproved, anonymous] = await Promise.all([
    signInApprovedHost(request), signInApprovedHost(request), signInApprovedHost(request, false), signIn(request),
  ]);
  const options = (session, data) => ({
    params: { ns: "demo-dududuck-bingo-default-rtdb", auth: session.idToken }, data,
  });
  const url = (account, path = "") => `http://127.0.0.1:9000/hostTemplates/${account.localId}${path}.json`;
  const template = { name: "活動", settings: { boardSize: 4 } };

  expect((await request.put(url(owner, "/answers/a"), options(owner, template))).ok()).toBeTruthy();
  expect((await request.get(url(owner), options(owner))).ok()).toBeTruthy();
  for (const session of [other, anonymous]) {
    expect((await request.get(url(owner), options(session))).ok()).toBeFalsy();
    expect((await request.put(url(owner, "/answers/b"), options(session, template))).ok()).toBeFalsy();
  }
  expect((await request.put(url(unapproved, "/answers/a"), options(unapproved, template))).ok()).toBeFalsy();
  expect((await request.put(url(owner, "/answers/c"), options(owner, { name: "缺設定" }))).ok()).toBeFalsy();
  expect((await request.put(url(owner, "/other"), options(owner, true))).ok()).toBeFalsy();
});
