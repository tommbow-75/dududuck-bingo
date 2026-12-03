import { expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";

function csvRows(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (!quoted && character === ",") {
      row.push(value); value = "";
    } else if (!quoted && character === "\n") {
      row.push(value.replace(/\r$/, "")); rows.push(row); row = []; value = "";
    } else value += character;
  }
  if (value || row.length) rows.push([...row, value]);
  return rows;
}

async function downloadedText(page) {
  await expect(page.getByRole("button", { name: "下載 CSV", exact: true })).toBeVisible();
  const event = page.waitForEvent("download", { timeout: 10_000 });
  await page.getByRole("button", { name: "下載 CSV", exact: true }).click();
  const download = await event;
  expect(download.suggestedFilename()).toMatch(/^bingo-.+\.csv$/);
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const content = Buffer.concat(chunks);
  expect(content.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  return content.toString("utf8");
}

test("房主可下載跨局逐線 CSV，重整後內容一致並追蹤未下載的新紀錄", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  try {
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.evaluate(() => { Math.random = () => 0; });
    for (let answer = 1; answer <= 16; answer += 1) {
      await page.getByRole("button", { name: "下一個", exact: true }).click();
      await expect(player.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
    }
    const first = await downloadedText(page);
    const rows = csvRows(first);
    expect(rows).toHaveLength(11);
    expect(rows[0]).toEqual(["局次", "玩家暱稱", "叫號序號", "叫出的答案", "連線方向", "連線編號", "累計連線數", "時間（Asia/Taipei UTC+08:00）"]);
    expect(rows.filter((row) => row[3] === "答案 16")).toHaveLength(3);
    await expect(player.getByRole("button", { name: "下載 CSV", exact: true })).toHaveCount(0);
    await page.reload();
    expect(await downloadedText(page)).toBe(first);
    await page.getByRole("button", { name: "準備下一局", exact: true }).click();
    await page.getByRole("button", { name: "開放填格" }).click();
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.evaluate(() => { Math.random = () => 0; });
    for (let answer = 1; answer <= 4; answer += 1) {
      await page.getByRole("button", { name: "下一個", exact: true }).click();
      await expect(player.getByText(`目前叫號：答案 ${answer}`, { exact: true })).toBeVisible();
    }
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    await page.getByRole("button", { name: "關閉房間", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "關閉房間", exact: true })).toContainText("尚有未下載的連線紀錄");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    const combined = csvRows(await downloadedText(page));
    expect(combined).toHaveLength(12);
    expect(combined.at(-1).slice(0, 7)).toEqual(["2", "阿寶", "4", "答案 4", "橫排", "1", "1"]);
    await page.getByRole("button", { name: "關閉房間", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "關閉房間", exact: true })).not.toContainText("尚有未下載的連線紀錄");
    await page.getByRole("button", { name: "確認關房" }).click();
    await expect(page.getByRole("button", { name: "下載 CSV", exact: true })).toHaveCount(0);
  } finally {
    await player.context().close();
  }
});

test("CSV 空狀態、特殊字元、公式文字和失敗重試都能正確處理", async ({ page, browser, request }) => {
  test.setTimeout(90_000);
  const player = await arrangeRoom(page, browser, { answerCount: 16 });
  try {
    for (let position = 1; position <= 16; position += 1) {
      await placeAnswer(player, position, `答案 ${position}`);
    }
    await page.getByRole("button", { name: "開始遊戲", exact: true }).click();
    await page.getByRole("button", { name: "結束遊戲", exact: true }).click();
    await expect(page.getByText("尚無連線紀錄。", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "下載 CSV", exact: true })).toBeDisabled();

    const roomId = new URL(page.url()).searchParams.get("room");
    const endpoint = `http://127.0.0.1:9000/rooms/${roomId}`;
    const admin = {
      headers: { Authorization: "Bearer owner" },
      params: { ns: "demo-dududuck-bingo-default-rtdb" },
    };
    const room = await (await request.get(`${endpoint}.json`, admin)).json();
    const playerUid = Object.keys(room.members)[0];
    // 用先前活動的已保存紀錄準備下載情境。
    const record = {
      playerUid, nickname: "=SUM(1,2)", direction: "row", lineNumber: 1,
      lineId: "row-1", roundNumber: 1, revision: 0, sequence: 4,
      answerId: "3", answer: '\t=1+1,\n"香蕉"', totalLines: 1,
      recordedAt: Date.UTC(2026, 11, 3, 16, 5, 6),
    };
    expect((await request.put(`${endpoint}/lineRecords/1/${playerUid}/row-1.json`, { ...admin, data: record })).ok()).toBeTruthy();
    await expect(page.getByRole("button", { name: "下載 CSV", exact: true })).toBeEnabled();
    const requestPattern = (url) => url.pathname.endsWith("/lineRecords.json");
    await page.route(requestPattern, (route) => route.fulfill({ status: 503, body: "暫時失敗" }));
    await page.getByRole("button", { name: "下載 CSV", exact: true }).click();
    await expect(page.getByText("無法下載紀錄，請確認房間有效並重新連線後再試。", { exact: true })).toBeVisible();
    await page.unroute(requestPattern);
    const rows = csvRows(await downloadedText(page));
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual(["1", "'=SUM(1,2)", "4", '\'\t=1+1,\n"香蕉"', "橫排", "1", "1", "2026-12-04 00:05:06"]);
  } finally {
    await player.context().close();
  }
});
