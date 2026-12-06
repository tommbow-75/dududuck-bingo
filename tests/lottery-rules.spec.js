import { expect, test } from "@playwright/test";
import { createArrangingRoom, signIn } from "./firebase-helpers.js";

function prizePool(prizes = [
  { name: "一般獎", quantity: 1, operator: ">=", value: 2 },
  { name: "限定獎", quantity: 1, operator: "=", value: 2 },
], id = "pool") {
  return { id, name: "主獎池", order: 0, version: 0, prizeCount: prizes.length,
    prizes: prizes.map((prize, order) => ({ id: `prize-${order}`, order, ...prize })) };
}

function savedResult(pool, groups, revision = 0) {
  const assignments = {};
  const prizes = pool.prizes.map((prize, prizeIndex) => {
    const winners = groups[prizeIndex];
    winners.forEach(({ uid }, winnerIndex) => { assignments[uid] = { prizeIndex, winnerIndex }; });
    return { prizeId: prize.id, winnerCount: winners.length, shortage: prize.quantity - winners.length,
      ...(winners.length ? { winners } : {}) };
  });
  return { revision, poolId: pool.id, config: pool, prizes,
    ...(Object.keys(assignments).length ? { assignments } : {}) };
}

async function lotteryRoom(request, { boardSize = 4, finished = true } = {}) {
  const fixture = await createArrangingRoom(request, boardSize ** 2);
  const { host, player, roomUrl, options } = fixture;
  const [second, spectator, stranger] = await Promise.all([signIn(request), signIn(request), signIn(request)]);
  const admin = { params: { ns: "demo-dududuck-bingo-default-rtdb" }, headers: { Authorization: "Bearer owner" } };
  const seed = (data) => request.patch(`${roomUrl}.json`, { ...admin, data });
  if (boardSize === 5) expect((await seed({ "setup/boardSize": 5 })).ok()).toBeTruthy();
  expect((await fixture.setBoard(boardSize ** 2)).ok()).toBeTruthy();
  const pool = prizePool();
  expect((await request.put(`${roomUrl}/prizePools/${pool.id}.json`, options(host, pool))).ok()).toBeTruthy();
  expect((await fixture.start()).ok()).toBeTruthy();
  const totals = { [player.localId]: 2, [second.localId]: 3 };
  expect((await seed({
    [`members/${second.localId}`]: { nickname: "小秋", joinedAt: Date.now() },
    [`members/${spectator.localId}`]: { nickname: "旁觀者", joinedAt: Date.now() },
    ...(finished ? { finish: { revision: 0, sequence: 0, reason: "host", totals } } : {}),
  })).ok()).toBeTruthy();
  const result = savedResult(pool, [[{ uid: second.localId, nickname: "小秋" }], [{ uid: player.localId, nickname: "小夏" }]]);
  const endpoint = `${roomUrl}/lotteryResults/${pool.id}.json`;
  return { ...fixture, pool, result, second, spectator, stranger, seed, endpoint,
    submit: (data = result, account = host) => request.put(endpoint, options(account, data)) };
}

for (const boardSize of [4, 5]) {
  test(`${boardSize}×${boardSize} 開局時若另一分頁剛存入不相容獎池，伺服器保留條件並拒絕開局`, async ({ request }) => {
    const fixture = await createArrangingRoom(request, boardSize ** 2);
    const { host, roomUrl, options } = fixture;
    if (boardSize === 5) {
      expect((await request.patch(`${roomUrl}.json`, {
        params: { ns: "demo-dududuck-bingo-default-rtdb" }, headers: { Authorization: "Bearer owner" },
        data: { "setup/boardSize": 5 },
      })).ok()).toBeTruthy();
    }
    expect((await fixture.setBoard(boardSize ** 2)).ok()).toBeTruthy();
    const pool = prizePool([{ name: "有條件獎", quantity: 1, operator: "=", value: 0 }]);
    expect((await request.put(`${roomUrl}/prizePools/pool.json`, options(host, pool))).ok()).toBeTruthy();
    // 模擬開局分頁已完成讀取檢查，另一分頁才保存新條件。
    expect((await request.get(`${roomUrl}/prizePools/pool.json`, options(host))).ok()).toBeTruthy();
    pool.prizes[0].value = boardSize === 4 ? 11 : 13;
    pool.version += 1;
    const markers = { "invalidPrizePools/4/pool/0": true,
      ...(boardSize === 5 ? { "invalidPrizePools/5/pool/0": true } : {}) };
    expect((await request.patch(`${roomUrl}.json`, options(host, { "prizePools/pool": pool, ...markers }))).ok()).toBeTruthy();
    expect((await fixture.start()).status()).toBe(401);
    expect((await request.delete(`${roomUrl}/invalidPrizePools/4/pool/0.json`, options(host))).status()).toBe(401);
    expect((await request.delete(`${roomUrl}/invalidPrizePools.json`, options(host))).status()).toBe(401);
    expect(await (await request.get(`${roomUrl}/prizePools/pool/prizes/0/value.json`, options(host))).json()).toBe(pool.prizes[0].value);
    pool.prizes[0].value = 0;
    pool.version += 1;
    expect((await request.patch(`${roomUrl}.json`, options(host, {
      "prizePools/pool": pool, "invalidPrizePools/4/pool/0": null, "invalidPrizePools/5/pool/0": null,
    }))).ok()).toBeTruthy();
    expect((await fixture.start()).ok()).toBeTruthy();
  });
}

test("同舊版本並發刪改獎項只接受一份，縮短獎池後不會遺留尺寸阻擋", async ({ request }) => {
  const fixture = await createArrangingRoom(request);
  const { host, roomUrl, options } = fixture;
  expect((await fixture.setBoard(16)).ok()).toBeTruthy();
  const pool = prizePool([{ name: "參加獎", quantity: 1, operator: ">=", value: 0 }]);
  expect((await request.put(`${roomUrl}/prizePools/pool.json`, options(host, pool))).ok()).toBeTruthy();
  const expanded = { ...pool, version: 1, prizeCount: 2, prizes: [...pool.prizes,
    { id: "large-board", name: "大棋盤獎", order: 1, quantity: 1, operator: "=", value: 11 }] };
  const shortened = { ...pool, version: 1 };
  const edits = await Promise.all([
    request.patch(`${roomUrl}.json`, options(host, { "prizePools/pool": expanded, "invalidPrizePools/4/pool/1": true })),
    request.patch(`${roomUrl}.json`, options(host, { "prizePools/pool": shortened, "invalidPrizePools/4/pool/1": null })),
  ]);
  expect(edits.map((response) => response.status()).sort()).toEqual([200, 401]);
  const current = await (await request.get(`${roomUrl}/prizePools/pool.json`, options(host))).json();
  const corrected = { ...pool, version: current.version + 1 };
  expect((await request.patch(`${roomUrl}.json`, options(host, {
    "prizePools/pool": corrected, "invalidPrizePools/4/pool/1": null, "invalidPrizePools/5/pool/1": null,
  }))).ok()).toBeTruthy();
  expect((await fixture.start()).ok()).toBeTruthy();
});

test("抽獎僅限已結束本局的房主，有效房間成員可讀而訪客不可讀", async ({ request }) => {
  const fixture = await lotteryRoom(request, { finished: false });
  const { host, player, second, spectator, stranger, roomUrl, options, result, endpoint, seed, submit } = fixture;
  expect((await submit()).status()).toBe(401);
  expect((await seed({ finish: { revision: 0, sequence: 0, reason: "host",
    totals: { [player.localId]: 2, [second.localId]: 3 } } })).ok()).toBeTruthy();
  for (const member of [player, spectator, stranger]) expect((await submit(result, member)).status()).toBe(401);
  expect((await submit()).ok()).toBeTruthy();
  for (const member of [host, player, spectator]) {
    expect(await (await request.get(endpoint, options(member))).json()).toEqual(result);
    expect((await request.get(`${roomUrl}/prizePools.json`, options(member))).ok()).toBeTruthy();
  }
  expect((await request.get(endpoint, options(stranger))).status()).toBe(401);
  expect((await request.get(`${roomUrl}/prizePools.json`, options(stranger))).status()).toBe(401);
});

for (const boardSize of [4, 5]) {
  test(`${boardSize}×${boardSize} 鎖定既有獎池，加碼須完整公布且條件可成立`, async ({ request }) => {
    const { host, player, roomUrl, options, pool } = await lotteryRoom(request, { boardSize });
    const target = `${roomUrl}/prizePools/${pool.id}.json`;
    expect((await request.patch(target, options(host, { name: "修改大獎" }))).status()).toBe(401);
    expect((await request.delete(target, options(host))).status()).toBe(401);
    const maximum = boardSize === 4 ? 10 : 12;
    const bonus = prizePool([{ name: "加碼", quantity: 1, operator: "=", value: maximum }], "bonus");
    const bonusTarget = `${roomUrl}/prizePools/bonus.json`;
    expect((await request.put(bonusTarget, options(player, bonus))).status()).toBe(401);
    for (const [operator, value] of [["<", 0], [">", maximum], ["=", maximum + 1]]) {
      const invalid = structuredClone(bonus);
      Object.assign(invalid.prizes[0], { operator, value });
      expect((await request.put(bonusTarget, options(host, invalid))).status()).toBe(401);
    }
    expect((await request.patch(`${roomUrl}.json`, options(host, {
      "prizePools/bonus": bonus,
      ...(boardSize === 5 ? { "invalidPrizePools/4/bonus/0": true } : {}),
    }))).ok()).toBeTruthy();
    expect((await request.patch(bonusTarget, options(host, { name: "抽前改名" }))).status()).toBe(401);
  });
}

test("整池結果須完整且與已公布規則、最終資格、名額和同池去重一致", async ({ request }) => {
  const { result, player, second, spectator, submit } = await lotteryRoom(request);
  const incomplete = structuredClone(result);
  incomplete.prizes.pop();
  delete incomplete.assignments[player.localId];
  const missingConfig = structuredClone(result);
  missingConfig.config.prizes.pop();
  const renamed = structuredClone(result);
  renamed.config.prizes[0].name = "不同獎品";
  const duplicate = structuredClone(result);
  duplicate.prizes[0].winners = [{ uid: player.localId, nickname: "小夏" }];
  delete duplicate.assignments[second.localId];
  const ineligible = structuredClone(result);
  ineligible.prizes[1].winners = [{ uid: spectator.localId, nickname: "旁觀者" }];
  delete ineligible.assignments[player.localId];
  ineligible.assignments[spectator.localId] = { prizeIndex: 1, winnerIndex: 0 };
  const wrongCondition = structuredClone(result);
  wrongCondition.prizes[0].winners = [{ uid: player.localId, nickname: "小夏" }];
  wrongCondition.prizes[1].winners = [{ uid: second.localId, nickname: "小秋" }];
  wrongCondition.assignments = { [player.localId]: { prizeIndex: 0, winnerIndex: 0 },
    [second.localId]: { prizeIndex: 1, winnerIndex: 0 } };
  const wrongShortage = structuredClone(result);
  wrongShortage.prizes[0].shortage = 1;
  const partialWinners = structuredClone(result);
  delete partialWinners.prizes[0].winners;
  const wrongNickname = structuredClone(result);
  wrongNickname.prizes[0].winners[0].nickname = "其他人";
  for (const invalid of [incomplete, missingConfig, renamed, duplicate, ineligible, wrongCondition,
    wrongShortage, partialWinners, wrongNickname, { ...result, revision: 1 }]) {
    expect((await submit(invalid)).status()).toBe(401);
  }
  expect((await submit()).ok()).toBeTruthy();
});

test("同池並發僅保存一次，結果與缺額不能事後改寫或刪除", async ({ request }) => {
  const { host, result, endpoint, roomUrl, options, submit } = await lotteryRoom(request);
  const responses = await Promise.all([submit(), submit()]);
  expect(responses.map((response) => response.status()).sort()).toEqual([200, 401]);
  expect(await (await request.get(endpoint, options(host))).json()).toEqual(result);
  expect((await submit()).status()).toBe(401);
  expect((await request.patch(endpoint, options(host, { "prizes/0/shortage": 1 }))).status()).toBe(401);
  expect((await request.delete(endpoint, options(host))).status()).toBe(401);
  expect((await request.delete(`${roomUrl}/lotteryResults.json`, options(host))).status()).toBe(401);
});

test("續局須一次清除全部結果，保留獎池並拒絕舊局回寫", async ({ request }) => {
  const { host, pool, result, roomUrl, options, endpoint, submit } = await lotteryRoom(request);
  expect((await submit()).ok()).toBeTruthy();
  const config = await (await request.get(`${roomUrl}/setup.json`, options(host))).json();
  delete config.startingPlayerUid;
  const changes = { setup: { ...config, phase: "draft", boardRevision: 1, roundNumber: 2, hostActivity: { ".sv": "timestamp" } },
    boards: null, calls: null, lastCall: null, lineScore: null, lineEvents: null, firstWinners: null, finish: null };
  expect((await request.patch(`${roomUrl}.json`, options(host, changes))).status()).toBe(401);
  expect(await (await request.get(endpoint, options(host))).json()).toEqual(result);
  expect((await request.patch(`${roomUrl}.json`, options(host, { ...changes, lotteryResults: null }))).ok()).toBeTruthy();
  expect(await (await request.get(`${roomUrl}/prizePools/${pool.id}.json`, options(host))).json()).toEqual(pool);
  expect(await (await request.get(endpoint, options(host))).json()).toBeNull();
  expect((await submit()).status()).toBe(401);
});

test("關房或三小時逾時後，停止讀寫獎池與結果", async ({ request }) => {
  for (const closed of [false, true]) {
    const { host, player, result, roomUrl, options, endpoint, seed, submit } = await lotteryRoom(request);
    expect((await submit()).ok()).toBeTruthy();
    if (closed) {
      expect((await request.put(`${roomUrl}.json`, options(host, { closed: true }))).ok()).toBeTruthy();
    } else {
      expect((await seed({ "setup/hostActivity": Date.now() - 3 * 60 * 60 * 1000 - 1 })).ok()).toBeTruthy();
    }
    for (const member of [host, player]) {
      expect((await request.get(endpoint, options(member))).status()).toBe(401);
      expect((await request.get(`${roomUrl}/prizePools.json`, options(member))).status()).toBe(401);
    }
    expect((await submit(result)).status()).toBe(401);
  }
});
