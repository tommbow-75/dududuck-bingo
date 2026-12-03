import { devices, expect, test } from "@playwright/test";
import { signIn } from "./firebase-helpers.js";
import { openRoom } from "./room-helpers.js";

test("房主開房後，玩家可從房間分享網址加入，雙方看到同一入房名單", async ({ page, browser }) => {
  const roomLink = await openRoom(page);
  await expect(page.getByRole("img", { name: "加入房間的 QR Code" }))
    .toHaveAttribute("src", /^data:image\/png;base64,/);

  const guest = await browser.newPage(devices["Pixel 7"]);
  try {
    await guest.goto(await roomLink.getAttribute("href"));
    await guest.getByLabel("暱稱").fill("阿寶");
    await guest.getByRole("button", { name: "加入房間" }).click();
    await expect(guest.getByRole("list", { name: "入房名單" })).toContainText("阿寶");
    await expect(page.getByRole("list", { name: "入房名單" })).toContainText("阿寶");
  } finally {
    await guest.close();
  }
});

test("同時送出相同暱稱時，只有一位玩家能加入，另一位可以更名重試", async ({ page, browser }) => {
  const roomLink = await openRoom(page);

  const guests = await Promise.all([
    browser.newPage(devices["Pixel 7"]),
    browser.newPage(devices["Pixel 7"]),
  ]);

  try {
    const roomUrl = await roomLink.getAttribute("href");
    await Promise.all(guests.map(async (guest) => {
      await guest.goto(roomUrl);
      await guest.getByLabel("暱稱").fill("阿寶");
    }));
    await Promise.all(guests.map((guest) =>
      guest.getByRole("button", { name: "加入房間" }).click()
    ));

    const duplicate = "這個暱稱已有人使用，請換一個。";
    const outcomes = await Promise.all(guests.map(async (guest) => {
      const roster = guest.getByRole("list", { name: "入房名單" });
      const message = guest.getByText(duplicate);
      await expect(roster.or(message)).toBeVisible();
      return message.isVisible();
    }));

    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const roomRoster = page.getByRole("list", { name: "入房名單" });
    await expect(roomRoster.getByRole("listitem")).toHaveCount(1);

    const rejectedGuest = guests[outcomes.indexOf(true)];
    await rejectedGuest.getByLabel("暱稱").fill("小晴");
    await rejectedGuest.getByRole("button", { name: "加入房間" }).click();
    await expect(roomRoster).toContainText("小晴");
    await expect(roomRoster.getByRole("listitem")).toHaveCount(2);
  } finally {
    await Promise.all(guests.map((guest) => guest.close()));
  }
});

test("未入房的身分無法列出房間、讀取入房名單或更改房主", async ({ page, request }) => {
  const roomLink = await openRoom(page);
  const roomUrl = new URL(await roomLink.getAttribute("href"));
  const roomId = roomUrl.searchParams.get("room");

  const authResponse = await request.post(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-dududuck-bingo",
    { data: { returnSecureToken: true } },
  );
  expect(authResponse.ok()).toBeTruthy();
  const { idToken, localId } = await authResponse.json();

  const databaseParams = { ns: "demo-dududuck-bingo-default-rtdb", auth: idToken };
  const roomsUrl = "http://127.0.0.1:9000/rooms";
  const listRooms = await request.get(`${roomsUrl}.json`, { params: databaseParams });
  const listMembers = await request.get(`${roomsUrl}/${roomId}/members.json`, {
    params: databaseParams,
  });
  const changeHost = await request.put(`${roomsUrl}/${roomId}/hostUid.json`, {
    params: databaseParams,
    headers: { "content-type": "application/json" },
    data: JSON.stringify(localId),
  });

  expect(listRooms.status()).toBe(401);
  expect(listMembers.status()).toBe(401);
  expect(changeHost.status()).toBe(401);
  await expect(roomLink).toBeVisible();
});

test("玩家不能把自己的入房時間改成過去的時間", async ({ page, request }) => {
  const roomLink = await openRoom(page);
  const roomId = new URL(await roomLink.getAttribute("href")).searchParams.get("room");
  const { idToken, localId } = await signIn(request);
  const join = (joinedAt) => request.patch(`http://127.0.0.1:9000/rooms/${roomId}.json`, {
    params: { ns: "demo-dududuck-bingo-default-rtdb", auth: idToken },
    data: {
      [`members/${localId}`]: { nickname: "小初", joinedAt },
      "nicknameClaims/小初": localId,
    },
  });

  expect((await join(0)).status()).toBe(401);
  expect((await join({ ".sv": "timestamp" })).ok()).toBeTruthy();
  await expect(page.getByRole("list", { name: "入房名單" })).toContainText("小初");
});
