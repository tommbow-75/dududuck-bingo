import { devices, expect, test } from "@playwright/test";
import { arrangeRoom, placeAnswer } from "./room-helpers.js";

async function joinObserver(browser, url, nickname) {
  const page = await browser.newPage(devices["Pixel 7"]);
  await page.goto(url);
  await page.getByLabel("暱稱").fill(nickname);
  await page.getByRole("button", { name: "加入房間" }).click();
  return page;
}

test("房主只讓已填滿的人參賽，未完成者與晚到者都能旁觀", async ({ page, browser }) => {
  const player = await arrangeRoom(page, browser);
  const url = await page.getByRole("link", { name: "房間加入網址" }).getAttribute("href");
  const unfinished = await joinObserver(browser, url, "小晴");

  try {
    const start = page.getByRole("button", { name: "開始遊戲", exact: true });
    await expect(start).toBeDisabled();
    await expect(page.getByText("尚有 2 人未填滿。")).toBeVisible();
    await placeAnswer(unfinished, 1, "答案 1");

    for (let index = 1; index <= 16; index += 1) {
      await placeAnswer(player, index, `答案 ${index}`);
    }
    await expect(start).toBeEnabled();
    await expect(page.getByText("尚有 1 人未填滿。")).toBeVisible();
    await start.click();

    const confirmation = page.getByRole("dialog", { name: "仍有人未填滿棋盤" });
    await expect(confirmation).toContainText("尚有 1 人未填滿。");
    await confirmation.getByRole("button", { name: "繼續等候" }).click();
    await expect(page.getByRole("heading", { name: "遊戲進行中" })).toBeHidden();
    await expect(unfinished.getByRole("region", { name: "我的棋盤" })).toBeVisible();

    await start.click();
    await confirmation.getByRole("button", { name: "只讓已填完的人參賽" }).click();
    await expect(page.getByRole("heading", { name: "遊戲進行中" })).toBeVisible();
    await expect(page.getByRole("list", { name: "入房名單" })).toContainText("阿寶 參賽");
    await expect(page.getByRole("list", { name: "入房名單" })).toContainText("小晴 旁觀");
    await expect(page.getByRole("button", { name: "更換棋盤尺寸" })).toBeHidden();

    await expect(player.getByText("你正在參賽。")).toBeVisible();
    await expect(player.getByRole("button", { name: "第 1 格：答案 1" })).toBeDisabled();
    await expect(player.getByLabel("選擇答案", { exact: true })).toBeHidden();

    await expect(unfinished.getByText("你正在旁觀本局。")).toBeVisible();
    await expect(unfinished.getByRole("region", { name: "我的棋盤" })).toBeHidden();
    await expect(unfinished.getByText("勝利門檻 1 條")).toBeVisible();

    const late = await joinObserver(browser, url, "小花");
    try {
      await expect(late.getByText("你正在旁觀本局。")).toBeVisible();
      await expect(late.getByRole("list", { name: "已確定的答案清單" })).toBeVisible();
    } finally {
      await late.close();
    }
  } finally {
    await Promise.all([player.close(), unfinished.close()]);
  }
});

test("Firebase 拒絕未備妥的開局，並將開局與最後一格修改依提交順序結算", async ({ request }) => {
  const signIn = async () => {
    const response = await request.post(
      "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-dududuck-bingo",
      { data: { returnSecureToken: true } },
    );
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const [host, player] = await Promise.all([signIn(), signIn()]);
  const roomId = crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const roomUrl = `http://127.0.0.1:9000/rooms/${roomId}`;
  const options = (session, data) => ({
    params: { ns: "demo-dududuck-bingo-default-rtdb", auth: session.idToken },
    data,
  });
  const timestamp = { ".sv": "timestamp" };

  const created = await request.put(`${roomUrl}.json`, options(host, {
    hostUid: host.localId, createdAt: timestamp,
  }));
  expect(created.ok()).toBeTruthy();

  const joined = await request.patch(`${roomUrl}.json`, options(player, {
    [`members/${player.localId}`]: { nickname: "小夏", joinedAt: timestamp },
    "nicknameClaims/小夏": player.localId,
  }));
  expect(joined.ok()).toBeTruthy();

  const setup = { phase: "arranging", boardSize: 4, winningLines: 1, boardRevision: 0 };
  const answers = Array.from({ length: 16 }, (_, index) => `答案 ${index + 1}`);
  const configured = await request.patch(`${roomUrl}.json`, options(host, { setup, answers }));
  expect(configured.ok()).toBeTruthy();

  const start = () => request.patch(`${roomUrl}/setup.json`, options(host, {
    phase: "playing", startingPlayerUid: player.localId,
  }));
  expect((await start()).status()).toBe(401);

  const setBoard = (size) => {
    const placements = Object.fromEntries(Array.from(
      { length: size }, (_, index) => [String(index), String(index)],
    ));
    return request.put(`${roomUrl}/boards/${player.localId}.json`, options(player, {
      revision: 0, cells: placements, answerCells: placements,
    }));
  };
  expect((await setBoard(16)).ok()).toBeTruthy();

  const [started, edited] = await Promise.all([start(), setBoard(15)]);
  expect([started.status(), edited.status()].sort()).toEqual([200, 401]);
  if (!started.ok()) {
    expect((await setBoard(16)).ok()).toBeTruthy();
    expect((await start()).ok()).toBeTruthy();
  }

  expect((await setBoard(15)).status()).toBe(401);
  const changedAnswers = await request.patch(
    `${roomUrl}/answers.json`,
    options(host, { "0": "替換答案" }),
  );
  expect(changedAnswers.status()).toBe(401);
});
