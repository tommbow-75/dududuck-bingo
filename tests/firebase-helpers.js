import { expect } from "@playwright/test";

export async function signIn(request) {
  const response = await request.post(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-dududuck-bingo",
    { data: { returnSecureToken: true } },
  );
  expect(response.ok()).toBeTruthy();
  return response.json();
}

export async function signInApprovedHost(request, approved = true) {
  const email = `host-${crypto.randomUUID()}@example.test`;
  const response = await request.post(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo-dududuck-bingo",
    { data: { requestUri: "http://localhost", postBody: new URLSearchParams({ providerId: "google.com", id_token: JSON.stringify({ sub: email, email, email_verified: true }) }).toString(), returnSecureToken: true } },
  );
  expect(response.ok()).toBeTruthy();
  const account = await response.json();
  if (approved) {
    const result = await request.put(`http://127.0.0.1:9000/approvedHosts/${account.localId}.json`, {
      params: { ns: "demo-dududuck-bingo-default-rtdb" },
      headers: { Authorization: "Bearer owner" }, data: true,
    });
    expect(result.ok()).toBeTruthy();
  }
  return { ...account, email };
}

export async function createArrangingRoom(request, answerCount = 16) {
  const [host, player] = await Promise.all([signInApprovedHost(request), signIn(request)]);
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
  const answers = Array.from({ length: answerCount }, (_, index) => `答案 ${index + 1}`);
  const configured = await request.patch(`${roomUrl}.json`, options(host, { setup, answers }));
  expect(configured.ok()).toBeTruthy();

  const start = () => request.patch(`${roomUrl}/setup.json`, options(host, {
    phase: "playing", startingPlayerUid: player.localId,
  }));

  const setBoard = (size) => {
    const placements = Object.fromEntries(Array.from(
      { length: size }, (_, index) => [String(index), String(index)],
    ));
    return request.put(`${roomUrl}/boards/${player.localId}.json`, options(player, {
      revision: 0, cells: placements, answerCells: placements,
    }));
  };

  return { host, player, roomUrl, options, start, setBoard };
}
