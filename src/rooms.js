import {
  child,
  get,
  onDisconnect,
  onValue,
  push,
  ref,
  runTransaction,
  serverTimestamp,
  set,
  update,
} from "firebase/database";
import { scoreCall } from "./line-scoring.js";
import { hasCompleteBoard } from "./player-board.js";
import { observeRoomLifetime } from "./room-lifetime.js";
import { drawPool, incompatiblePrizeIndexes, orderedPools, poolCompatibilityWrites, poolProblems } from "./lottery.js";

export const MAX_NICKNAME_LENGTH = 32;
export const MAX_ROOM_NAME_LENGTH = 30;
const roomIdPattern = /^[A-Za-z0-9_-]{20}$/;
const invalidKey = /[.#$\[\]/\x00-\x1F\x7F]/u;

export class RoomError extends Error {}

export class ClosedRoomError extends RoomError {
  constructor() {
    super("房間已關閉");
  }
}

export function eligibleRoomPlayers(room, config, members) {
  const guests = members.filter(({ uid }) => uid !== room.hostUid);
  if (!config?.hostParticipates) return guests;
  const nickname = guests.some((guest) => guest.nickname === "房主") ? "房主（主持）" : "房主";
  return [{ uid: room.hostUid, nickname, joinedAt: 0 }, ...guests];
}

function orderedMembers(snapshot) {
  const members = Object.entries(snapshot.val() ?? {}).map(
    ([memberUid, member]) => ({ uid: memberUid, ...member }),
  );
  return members.sort((left, right) => left.joinedAt - right.joinedAt || left.uid.localeCompare(right.uid, "en"));
}

export const DEFAULT_ROOM_NAME = "同樂賓果";

function normalizeRoomName(value = "") {
  return value.normalize("NFC").trim() || DEFAULT_ROOM_NAME;
}

export function createRoomService(database, uid, { readRoomLifetime, writeOnline, readOnline }) {
  const roomsRef = ref(database, "rooms");
  const subscriptions = new Map();
  let hostSession;

  function roomRef(roomId) {
    if (!roomIdPattern.test(roomId)) {
      throw new ClosedRoomError();
    }
    return child(roomsRef, roomId);
  }

  async function findRoom(roomId) {
    const target = roomRef(roomId);
    let host;
    let membership;
    try {
      [host, membership] = await Promise.all([
        get(child(target, "hostUid")),
        get(child(target, `members/${uid}`)),
      ]);
    } catch (error) {
      if (/permission[ _-]denied/i.test(`${error.code ?? ""} ${error.message ?? ""}`)) {
        throw new ClosedRoomError();
      }
      throw error;
    }

    if (!host.exists()) {
      throw new ClosedRoomError();
    }

    return {
      id: roomId,
      hostUid: host.val(),
      isHost: host.val() === uid,
      membership: membership.val(),
    };
  }

  async function canCreateRoom() {
    const approval = await get(ref(database, `approvedHosts/${uid}`));
    return approval.val() === true;
  }

  async function createRoom(initialSettings, rawName) {
    const target = push(roomsRef);
    const draft = initialSettings?.boardSize ? setupData(initialSettings, "draft") : {};
    const prizePools = initialSettings?.prizePools ? Object.fromEntries(Object.values(initialSettings.prizePools)
      .map((pool) => [pool.id, { ...pool, version: 0 }])) : undefined;
    const invalidPrizePools = Object.fromEntries([4, 5].flatMap((size) => {
      const invalid = Object.fromEntries(Object.values(prizePools ?? {}).flatMap((pool) => {
        const indexes = incompatiblePrizeIndexes(pool, size);
        return indexes ? [[pool.id, indexes]] : [];
      }));
      return Object.keys(invalid).length ? [[String(size), invalid]] : [];
    }));
    await set(target, { hostUid: uid, createdAt: serverTimestamp(), name: normalizeRoomName(rawName), ...draft,
      ...(prizePools && Object.keys(prizePools).length ? { prizePools } : {}),
      ...(Object.keys(invalidPrizePools).length ? { invalidPrizePools } : {}) });
    return { id: target.key, hostUid: uid, isHost: true, membership: null };
  }

  function trackSubscription(roomId, unsubscribe) {
    const active = subscriptions.get(roomId) ?? new Set();
    active.add(unsubscribe);
    subscriptions.set(roomId, active);
    return () => { if (active.delete(unsubscribe)) unsubscribe(); };
  }

  function watch(roomId, path, onSnapshot, onError) {
    return trackSubscription(roomId, onValue(child(roomRef(roomId), path), onSnapshot, onError));
  }

  function watchRoomName(roomId, onName, onError) {
    return watch(roomId, "name", (snapshot) => onName(snapshot.val() ?? DEFAULT_ROOM_NAME), onError);
  }

  async function saveRoomName(roomId, rawName) {
    const session = requireHostConnection(roomId);
    const configured = (await get(child(roomRef(roomId), "setup"))).exists();
    await writeOnline(roomId, {
      name: normalizeRoomName(rawName),
      ...(configured ? { "setup/hostActivity": serverTimestamp() }
        : { setup: setupData({ boardSize: 4, winningLines: 1 }, "draft").setup }),
    }, () => requireHostConnection(roomId, session));
  }

  function watchRoomLifetime(roomId, callbacks) {
    trackSubscription(roomId, observeRoomLifetime(database, roomRef(roomId), () => readRoomLifetime(roomId), callbacks));
  }

  function stopWatchingRoom(roomId) {
    const active = subscriptions.get(roomId);
    if (!active) return;
    subscriptions.delete(roomId);
    for (const unsubscribe of active) unsubscribe();
    active.clear();
  }

  function closeRoom(roomId) {
    const session = requireHostConnection(roomId);
    return writeOnline(roomId, null, () => requireHostConnection(roomId, session));
  }

  async function joinRoom(roomId, rawNickname) {
    const nickname = rawNickname.normalize("NFC").trim();
    if (nickname.length === 0) {
      throw new RoomError("請輸入暱稱。");
    }
    if (nickname === "房主") {
      throw new RoomError("這個暱稱已有人使用，請換一個。");
    }
    if (nickname.length > MAX_NICKNAME_LENGTH || invalidKey.test(nickname)) {
      throw new RoomError("請使用 32 字以內的暱稱，避免使用 . # $ [ ] /。");
    }

    const target = roomRef(roomId);
    try {
      await update(target, {
        [`members/${uid}`]: { nickname, joinedAt: serverTimestamp() },
        [`nicknameClaims/${nickname}`]: uid,
      });
    } catch (error) {
      if (String(error.code).toLowerCase() !== "permission_denied") {
        throw error;
      }

      // An overlapping request from this browser may already have joined.
      const room = await findRoom(roomId);
      if (room.membership) {
        return room;
      }
      throw new RoomError("這個暱稱已有人使用，請換一個。");
    }
    return findRoom(roomId);
  }

  function watchMembers(roomId, onMembers, onError) {
    watch(roomId, "members", (snapshot) => {
      onMembers(orderedMembers(snapshot));
    }, onError);
  }

  function connectHost(roomId, onConnection, onError) {
    const connections = child(roomRef(roomId), "hostConnections");
    const localKeys = new Set();
    let active;
    let registered = false;

    function notifyConnection() {
      if (registered && navigator.onLine) hostSession ??= { roomId };
      else hostSession = undefined;
      onConnection(hostSession !== undefined);
    }

    async function register(connection) {
      await onDisconnect(connection).remove();
      if (active !== connection) return;
      const changes = Object.fromEntries([...localKeys].map((key) => [key, null]));
      changes[connection.key] = true;
      localKeys.add(connection.key);
      await update(connections, changes);
      if (active !== connection) return;
      localKeys.clear();
      localKeys.add(connection.key);
      registered = true;
      notifyConnection();
    }

    window.addEventListener("online", notifyConnection);
    window.addEventListener("offline", notifyConnection);
    const stopConnectionWatch = onValue(ref(database, ".info/connected"), (snapshot) => {
      active = snapshot.val() === true ? push(connections) : undefined;
      registered = false;
      notifyConnection();
      if (active) void register(active).catch(onError);
    }, onError);
    trackSubscription(roomId, () => {
      active = undefined;
      hostSession = undefined;
      stopConnectionWatch();
      window.removeEventListener("online", notifyConnection);
      window.removeEventListener("offline", notifyConnection);
    });
  }

  function watchHostPresence(roomId, onPresence, onError) {
    watch(roomId, "hostConnections", (snapshot) => {
      onPresence(snapshot.exists());
    }, onError);
  }

  function requireHostConnection(roomId, session = hostSession) {
    if (session?.roomId !== roomId || session !== hostSession || !navigator.onLine) {
      throw new RoomError("你已離線，重新連線後可接續叫號。");
    }
    return session;
  }

  function setupData({ boardSize, winningLines, answers, callMode = "random", placementQuota = 0 }, phase, previous) {
    return {
      setup: {
        boardSize,
        winningLines,
        callMode,
        placementQuota,
        phase,
        boardRevision: previous?.boardRevision ?? 0,
        roundNumber: previous?.roundNumber ?? 1,
        hostParticipates: callMode === "random" && previous?.hostParticipates === true,
        hostActivity: serverTimestamp(),
      },
      answers,
    };
  }

  function saveSetup(roomId, settings, phase, previous) {
    return update(roomRef(roomId), setupData(settings, phase, previous));
  }

  function prepareNextRound(roomId, { startingPlayerUid, ...config }) {
    return update(roomRef(roomId), {
      setup: { ...config, phase: "draft", boardRevision: config.boardRevision + 1, roundNumber: (config.roundNumber ?? 1) + 1, hostActivity: serverTimestamp() },
      boards: null,
      calls: null,
      lastCall: null,
      lineScore: null,
      lineEvents: null,
      firstWinners: null,
      finish: null,
      lotteryResults: null,
    });
  }

  async function setCallMode(roomId, revision, callMode) {
    const result = await runTransaction(child(roomRef(roomId), "setup"), (config) => {
      if (config?.phase !== "arranging" || (config.boardRevision ?? 0) !== revision) {
        return;
      }
      const hostParticipates = callMode === "random" && config.hostParticipates === true;
      return { ...config, callMode, hostParticipates, hostActivity: serverTimestamp() };
    }, { applyLocally: false });
    if (!result.committed) throw new RoomError("遊戲設定已變更，請重新確認叫號模式。");
  }

  async function setPlacementQuota(roomId, revision, placementQuota) {
    const result = await runTransaction(child(roomRef(roomId), "setup"), (config) => {
      if (config?.phase !== "arranging" || (config.boardRevision ?? 0) !== revision) {
        return;
      }
      return { ...config, hostParticipates: config.hostParticipates === true, placementQuota, hostActivity: serverTimestamp() };
    }, { applyLocally: false });
    if (!result.committed) throw new RoomError("遊戲設定已變更，請重新確認取名人數。");
  }

  function resizeBoard(roomId, config, boardSize, winningLines) {
    return update(roomRef(roomId), {
      setup: {
        ...config,
        boardSize,
        winningLines,
        boardRevision: (config.boardRevision ?? 0) + 1,
        hostActivity: serverTimestamp(),
      },
      boards: null,
    });
  }

  async function saveBoardCell(roomId, revision, cell, answer) {
    const target = child(roomRef(roomId), `boards/${uid}`);
    const result = await runTransaction(target, (board) => {
      const position = String(cell);
      const occupied = board?.answerCells?.[answer];
      if ((board && board.revision !== revision) || (occupied !== undefined && occupied !== position)) return;

      const cells = { ...board?.cells };
      if (answer === "") delete cells[position];
      else cells[position] = answer;
      const answerCells = Object.fromEntries(
        Object.entries(cells).map(([index, value]) => [value, index]),
      );
      return { revision, cells, answerCells };
    }, { applyLocally: false });
    if (!result.committed) throw new RoomError("這個答案已在其他格使用，或棋盤已更新，請重新選擇。");
  }

  async function fillBoard(roomId, { boardRevision = 0, boardSize, phase }, answerCount) {
    const cellCount = boardSize ** 2;
    if (phase !== "arranging" || answerCount < cellCount) {
      throw new RoomError("尚未開放填格或答案不足，請重新確認遊戲設定。");
    }
    const candidates = Array.from({ length: answerCount }, (_, index) => String(index));
    for (let index = candidates.length - 1; index > 0; index -= 1) {
      const picked = Math.floor(Math.random() * (index + 1));
      [candidates[index], candidates[picked]] = [candidates[picked], candidates[index]];
    }

    const result = await runTransaction(child(roomRef(roomId), `boards/${uid}`), (board) => {
      if (board && board.revision !== boardRevision) return;
      const cells = { ...board?.cells };
      const used = new Set(Object.values(cells));
      const remaining = candidates.filter((answer) => !used.has(answer));
      for (let position = 0; position < cellCount; position += 1) {
        if (cells[position] === undefined) cells[position] = remaining.shift();
      }
      const answerCells = Object.fromEntries(
        Object.entries(cells).map(([index, answer]) => [answer, index]),
      );
      return { revision: boardRevision, cells, answerCells };
    }, { applyLocally: false });
    if (!result.committed) throw new RoomError("棋盤已更新，請重新確認後再填格。");
  }

  function watchOwnBoard(roomId, onBoard, onError) {
    watch(roomId, `boards/${uid}`, (snapshot) => {
      onBoard(snapshot.val());
    }, onError);
  }

  function watchBoards(roomId, onBoards, onError) {
    watch(roomId, "boards", (snapshot) => {
      onBoards(snapshot.val() ?? {});
    }, onError);
  }

  async function setHostParticipation(roomId, revision, hostParticipates) {
    const result = await runTransaction(child(roomRef(roomId), "setup"), (config) => {
      if (config?.phase !== "arranging" || config.callMode === "manual"
        || (config.boardRevision ?? 0) !== revision) {
        return;
      }
      return { ...config, hostParticipates, hostActivity: serverTimestamp() };
    }, { applyLocally: false });
    if (!result.committed) throw new RoomError("遊戲設定已變更，請重新確認參賽設定。");
  }

  async function publishCall(roomId, revision, answerId, sequence) {
    const session = requireHostConnection(roomId);
    const target = roomRef(roomId);
    const changed = "叫號紀錄已變更，請確認後再叫號。";
    try {
      const [setup, boards, members, calls, answers, firstWinners, finish, score] = await Promise.all(
        ["setup", "boards", "members", "calls", "answers", "firstWinners", "finish", "lineScore"]
          .map((path) => get(child(target, path))),
      );
      const config = setup.val();
      const previousScore = score.val();
      const calledAnswers = [];
      calls.forEach((answer) => { calledAnswers.push(answer.key); });
      if (finish.exists() || config?.phase !== "playing" || config.boardRevision !== revision
        || calledAnswers.length !== sequence - 1 || calledAnswers.includes(answerId)
        || (config.placementQuota > 0 && (previousScore?.sequence ?? 0) !== sequence - 1)) {
        throw new RoomError(changed);
      }

      const players = eligibleRoomPlayers({ hostUid: uid }, config, orderedMembers(members));
      const { totals, playersWithNewLines } = scoreCall(config, players, boards.val() ?? {}, calledAnswers, answerId);
      const hasAnnouncement = playersWithNewLines.length > 0;
      const writes = {
        [`calls/${answerId}`]: sequence,
        lastCall: { answerId, sequence, revision },
        lineScore: { sequence, revision, totals, hasAnnouncement },
        "setup/hostActivity": serverTimestamp(),
      };
      if (hasAnnouncement) {
        writes[`lineEvents/${answerId}`] = { sequence, revision, players: playersWithNewLines };
      }
      if (!firstWinners.exists()) {
        const winners = Object.fromEntries(Object.entries(totals)
          .filter(([, total]) => total >= config.winningLines)
          .map(([playerUid]) => [playerUid, true]));
        if (Object.keys(winners).length > 0) {
          writes.firstWinners = { sequence, revision, players: winners };
        }
      }
      let placements;
      let quotaReached = false;
      if (config.placementQuota > 0) {
        const previousPlacements = previousScore?.placements ?? {};
        const rank = Object.keys(previousPlacements).length + 1;
        const qualified = Object.entries(totals)
          .filter(([playerUid, total]) => total >= config.winningLines && !Object.hasOwn(previousPlacements, playerUid))
          .map(([playerUid]) => [playerUid, rank]);
        placements = { ...previousPlacements, ...Object.fromEntries(qualified) };
        const placementCount = Object.keys(placements).length;
        writes.lineScore.placements = placements;
        writes.lineScore.placementCount = placementCount;
        quotaReached = placementCount >= config.placementQuota;
      }
      const exhausted = sequence === answers.size;
      if (exhausted || quotaReached) {
        writes.finish = { revision, sequence, reason: exhausted ? "answers" : "quota", totals };
        if (placements) writes.finish.placements = placements;
      }
      await writeOnline(roomId, writes, () => requireHostConnection(roomId, session));
    } catch (error) {
      if (String(error.code).toLowerCase() === "permission_denied") {
        throw new RoomError(changed);
      }
      throw error;
    }
  }

  async function finishRound(roomId, revision, sequence) {
    const session = requireHostConnection(roomId);
    const target = roomRef(roomId);
    const changed = "叫號進度已變更，請確認最新結果後再結束遊戲。";
    try {
      const [setup, score] = await Promise.all(
        ["setup", "lineScore"].map((path) => get(child(target, path))),
      );
      const config = setup.val();
      const currentScore = score.val();
      if (config?.phase !== "playing" || config.boardRevision !== revision
        || (currentScore?.sequence ?? 0) !== sequence) {
        throw new RoomError(changed);
      }

      let totals = currentScore?.totals;
      if (sequence === 0) {
        const [boards, members] = await Promise.all(
          ["boards", "members"].map((path) => get(child(target, path))),
        );
        const players = eligibleRoomPlayers({ hostUid: uid }, config, orderedMembers(members));
        const roomBoards = boards.val() ?? {};
        totals = Object.fromEntries(players
          .filter(({ uid: playerUid }) => hasCompleteBoard(config, roomBoards[playerUid]))
          .map(({ uid: playerUid }) => [playerUid, 0]));
      }

      const outcome = { revision, sequence, reason: "host", totals };
      if (currentScore?.placements) outcome.placements = currentScore.placements;
      await writeOnline(roomId, { finish: outcome, "setup/hostActivity": serverTimestamp() },
        () => requireHostConnection(roomId, session));
    } catch (error) {
      if (String(error.code).toLowerCase() === "permission_denied") {
        throw new RoomError(changed);
      }
      throw error;
    }
  }

  function watchFirstWinners(roomId, onWinners, onError) {
    watch(roomId, "firstWinners", (snapshot) => {
      onWinners(snapshot.val());
    }, onError);
  }

  function watchFinish(roomId, onFinish, onError) {
    watch(roomId, "finish", (snapshot) => {
      onFinish(snapshot.val());
    }, onError);
  }

  function watchCalls(roomId, onCalls, onError) {
    watch(roomId, "calls", (snapshot) => {
      const calls = [];
      snapshot.forEach((call) => {
        calls.push({ answerId: call.key, sequence: call.val() });
      });
      calls.sort((left, right) => left.sequence - right.sequence);
      onCalls(calls);
    }, onError);
  }

  function watchLineEvents(roomId, onEvents, onError) {
    watch(roomId, "lineEvents", (snapshot) => {
      const events = [];
      snapshot.forEach((event) => { events.push({ answerId: event.key, ...event.val() }); });
      events.sort((left, right) => left.sequence - right.sequence);
      onEvents(events);
    }, onError);
  }

  async function startRound(roomId, revision, startingPlayerUid) {
    const changed = "棋盤完成狀況或遊戲設定已變更，請重新確認後再開局。";
    try {
      const [poolSnapshot, configSnapshot] = await Promise.all([
        get(child(roomRef(roomId), "prizePools")), get(child(roomRef(roomId), "setup")),
      ]);
      const problems = orderedPools(poolSnapshot.val()).flatMap((pool) => poolProblems(pool, configSnapshot.val()?.boardSize));
      if (problems.length) throw new RoomError(problems.join("\n"));
      const result = await runTransaction(child(roomRef(roomId), "setup"), (config) => {
        if (config?.phase !== "arranging" || (config.boardRevision ?? 0) !== revision) {
          return;
        }
        return { ...config, phase: "playing", boardRevision: revision, startingPlayerUid, hostActivity: serverTimestamp() };
      }, { applyLocally: false });
      if (!result.committed) throw new RoomError(changed);
    } catch (error) {
      if (String(error.code).toLowerCase() === "permission_denied") {
        throw new RoomError(changed);
      }
      throw error;
    }
  }

  function watchPrizePools(roomId, callback, onError) {
    return watch(roomId, "prizePools", (snapshot) => callback(snapshot.val() ?? {}), onError);
  }

  function watchLotteryResults(roomId, callback, onError) {
    return watch(roomId, "lotteryResults", (snapshot) => callback(snapshot.val() ?? {}), onError);
  }

  async function savePrizePool(roomId, revision, pool) {
    const session = requireHostConnection(roomId);
    const [setupSnapshot, previous] = await Promise.all([
      get(child(roomRef(roomId), "setup")), get(child(roomRef(roomId), `prizePools/${pool.id}`)),
    ]);
    const configured = setupSnapshot.exists();
    const currentPool = { ...pool, version: previous.exists() ? (previous.val().version ?? 0) + 1 : 0 };
    await writeOnline(roomId, {
      [`prizePools/${pool.id}`]: currentPool,
      ...poolCompatibilityWrites(currentPool, previous.val()),
      ...(configured ? { "setup/boardRevision": revision, "setup/hostActivity": serverTimestamp() }
        : { setup: setupData({ boardSize: 4, winningLines: 1 }, "draft").setup }),
    }, () => requireHostConnection(roomId, session));
  }

  async function deletePrizePool(roomId, revision, poolId) {
    const session = requireHostConnection(roomId);
    const configured = (await get(child(roomRef(roomId), "setup"))).exists();
    await writeOnline(roomId, {
      [`prizePools/${poolId}`]: null,
      [`invalidPrizePools/4/${poolId}`]: null,
      [`invalidPrizePools/5/${poolId}`]: null,
      ...(configured ? { "setup/boardRevision": revision, "setup/hostActivity": serverTimestamp() } : {}),
    }, () => requireHostConnection(roomId, session));
  }

  async function drawPrizePool(roomId, revision, poolId) {
    const session = requireHostConnection(roomId);
    const [config, finish, pool, existing, members] = await Promise.all(
      ["setup", "finish", `prizePools/${poolId}`, `lotteryResults/${poolId}`, "members"]
        .map((path) => readOnline(roomId, path)),
    );
    if (config?.boardRevision !== revision || finish?.revision !== revision || config.phase !== "playing" || !pool) {
      throw new RoomError("本局或獎池已變更，請確認最新畫面。");
    }
    if (existing) return existing;
    const problems = poolProblems(pool, config.boardSize);
    if (problems.length) throw new RoomError(problems.join("\n"));
    const players = eligibleRoomPlayers({ hostUid: uid }, config, Object.entries(members ?? {}).map(([uid, member]) => ({ uid, ...member })));
    const result = drawPool(pool, finish, players);
    try {
      await writeOnline(roomId, {
        [`lotteryResults/${poolId}`]: result, "setup/hostActivity": serverTimestamp(),
      }, () => requireHostConnection(roomId, session));
      return result;
    } catch (error) {
      // 回應遺失與另一分頁先提交都以伺服器保存結果為準，絕不自動重抽。
      const saved = await readOnline(roomId, `lotteryResults/${poolId}`);
      if (saved?.revision === revision) return saved;
      throw new RoomError("未能確認抽獎完成，尚未公布中獎名單。請重新連線後核對再試。");
    }
  }

  function watchSetup(roomId, onSetup, onError) {
    watch(roomId, "setup", (snapshot) => {
      onSetup(snapshot.val());
    }, onError);
  }

  function watchAnswers(roomId, onAnswers, onError) {
    return watch(roomId, "answers", (snapshot) => {
      const answers = [];
      snapshot.forEach((answer) => {
        answers.push(answer.val());
      });
      onAnswers(answers);
    }, onError);
  }

  return {
    canCreateRoom, createRoom, findRoom, joinRoom, watchMembers, saveSetup, setCallMode, setPlacementQuota, watchSetup, watchAnswers,
    watchRoomName, saveRoomName,
    closeRoom, watchRoomLifetime, stopWatchingRoom,
    connectHost, watchHostPresence,
    resizeBoard, saveBoardCell, fillBoard, watchOwnBoard, watchBoards,
    startRound, setHostParticipation, publishCall, watchCalls, watchLineEvents,
    finishRound, prepareNextRound, watchFirstWinners, watchFinish,
    savePrizePool, deletePrizePool, drawPrizePool, watchPrizePools, watchLotteryResults,
  };
}
