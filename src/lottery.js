// 獎池的資格、預覽與抽選共用同一份分配規則。
export const lotteryOperators = ["=", ">=", "<=", ">", "<"];

export function matchesLines(lines, operator, value) {
  switch (operator) {
    case "=": return lines === value;
    case ">=": return lines >= value;
    case "<=": return lines <= value;
    case ">": return lines > value;
    case "<": return lines < value;
    default: return false;
  }
}

export function orderedPools(pools = {}) {
  return Object.values(pools ?? {}).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function poolProblems(pool, boardSize = 4) {
  const maximum = boardSize === 5 ? 12 : 10;
  const problems = [];
  if (!pool.name?.trim()) problems.push("請輸入獎池名稱。");
  if (!Array.isArray(pool.prizes) || pool.prizes.length === 0) problems.push("獎池至少需要一個獎項。");
  for (const [index, prize] of (pool.prizes ?? []).entries()) {
    const label = prize.name?.trim() || `第 ${index + 1} 獎項`;
    if (!prize.name?.trim()) problems.push(`第 ${index + 1} 獎項請輸入名稱。`);
    if (!Number.isSafeInteger(prize.quantity) || prize.quantity < 1) problems.push(`${label}：中獎人數請填正整數。`);
    if (!lotteryOperators.includes(prize.operator) || !Number.isInteger(prize.value) || prize.value < 0 || prize.value > maximum) {
      problems.push(`${label}：最終連線數請填 0 到 ${maximum} 的整數。`);
    } else if (!Array.from({ length: maximum + 1 }, (_, count) => count).some((count) => matchesLines(count, prize.operator, prize.value))) {
      problems.push(`${label}：條件不可能成立，請修正。`);
    }
  }
  return problems;
}

export function incompatiblePrizeIndexes(pool, boardSize) {
  const maximum = boardSize === 5 ? 12 : 10;
  const indexes = Object.fromEntries(pool.prizes.flatMap((prize, index) => {
    const possible = Number.isInteger(prize.value) && prize.value >= 0 && prize.value <= maximum
      && Array.from({ length: maximum + 1 }, (_, lines) => lines).some((lines) => matchesLines(lines, prize.operator, prize.value));
    return possible ? [] : [[String(index), true]];
  }));
  return Object.keys(indexes).length ? indexes : null;
}

export function poolCompatibilityWrites(pool, previous) {
  const count = Math.max(pool.prizes.length, previous?.prizeCount ?? 0);
  return Object.fromEntries([4, 5].flatMap((size) => {
    const invalid = incompatiblePrizeIndexes(pool, size);
    return Array.from({ length: count }, (_, index) => [`invalidPrizePools/${size}/${pool.id}/${index}`, invalid?.[index] ?? null]);
  }));
}

function shuffled(values) {
  const result = [...values];
  const random = new Uint32Array(1);
  for (let index = result.length - 1; index > 0; index -= 1) {
    crypto.getRandomValues(random);
    const other = Math.floor((random[0] / 2 ** 32) * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function allocate(pool, totals, randomize) {
  const players = Object.keys(totals ?? {});
  const slots = [];
  const assigned = new Map();
  const candidates = pool.prizes.map((prize) => {
    const eligible = players.filter((uid) => matchesLines(totals[uid], prize.operator, prize.value));
    return randomize ? shuffled(eligible) : eligible;
  });

  // 依優先順序增加名額，以增廣路徑重新安置既有人選。
  // 已填滿的較前名額不會流失；後面的窄條件仍能取回必要的人選。
  function augment(slotIndex, visited) {
    const prizeIndex = slots[slotIndex];
    for (const uid of candidates[prizeIndex]) {
      if (visited.has(uid)) continue;
      visited.add(uid);
      if (!assigned.has(uid) || augment(assigned.get(uid), visited)) {
        assigned.set(uid, slotIndex);
        return true;
      }
    }
    return false;
  }

  pool.prizes.forEach((prize, prizeIndex) => {
    for (let count = 0; count < Math.min(prize.quantity, players.length); count += 1) {
      const slotIndex = slots.push(prizeIndex) - 1;
      if (!augment(slotIndex, new Set())) break;
    }
  });
  return pool.prizes.map((_, prizeIndex) => [...assigned]
    .filter(([, slotIndex]) => slots[slotIndex] === prizeIndex).map(([uid]) => uid));
}

export function previewPool(pool, totals) {
  const assignments = allocate(pool, totals, false);
  const prizes = pool.prizes.map((prize, index) => ({
    prizeId: prize.id, winnerCount: assignments[index].length, shortage: prize.quantity - assignments[index].length,
  }));
  return { prizes, shortage: prizes.reduce((sum, prize) => sum + prize.shortage, 0) };
}

export function drawPool(pool, finish, players) {
  const selected = allocate(pool, finish.totals, true);
  const names = new Map(players.map(({ uid, nickname }) => [uid, nickname]));
  const assignments = {};
  const prizes = pool.prizes.map((prize, prizeIndex) => {
    const winners = selected[prizeIndex].map((uid, winnerIndex) => {
      assignments[uid] = { prizeIndex, winnerIndex };
      return { uid, nickname: names.get(uid) ?? "參賽玩家" };
    });
    return { prizeId: prize.id, winnerCount: winners.length, shortage: prize.quantity - winners.length,
      ...(winners.length ? { winners } : {}) };
  });
  return { revision: finish.revision, poolId: pool.id, config: pool, prizes,
    ...(Object.keys(assignments).length ? { assignments } : {}) };
}
