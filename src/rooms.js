import {
  child,
  get,
  onValue,
  push,
  ref,
  runTransaction,
  serverTimestamp,
  set,
  update,
} from "firebase/database";

export const MAX_NICKNAME_LENGTH = 32;
const roomIdPattern = /^[A-Za-z0-9_-]{20}$/;
const invalidKey = /[.#$\[\]/\x00-\x1F\x7F]/u;

export class RoomError extends Error {}

export function createRoomService(database, uid) {
  const roomsRef = ref(database, "rooms");

  function roomRef(roomId) {
    if (!roomIdPattern.test(roomId)) {
      throw new RoomError("房間已關閉");
    }
    return child(roomsRef, roomId);
  }

  async function findRoom(roomId) {
    const target = roomRef(roomId);
    const [host, membership] = await Promise.all([
      get(child(target, "hostUid")),
      get(child(target, `members/${uid}`)),
    ]);

    if (!host.exists()) {
      throw new RoomError("房間已關閉");
    }

    return {
      id: roomId,
      isHost: host.val() === uid,
      membership: membership.val(),
    };
  }

  async function createRoom() {
    const target = push(roomsRef);
    await set(target, { hostUid: uid, createdAt: serverTimestamp() });
    return { id: target.key, isHost: true, membership: null };
  }

  async function joinRoom(roomId, rawNickname) {
    const nickname = rawNickname.normalize("NFC").trim();
    if (nickname.length === 0) {
      throw new RoomError("請輸入暱稱。");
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
    return { id: roomId, isHost: false, membership: { nickname } };
  }

  function watchMembers(roomId, onMembers, onError) {
    return onValue(
      child(roomRef(roomId), "members"),
      (snapshot) => {
        const members = Object.entries(snapshot.val() ?? {}).map(
          ([memberUid, member]) => ({ uid: memberUid, ...member }),
        );
        members.sort((left, right) => left.joinedAt - right.joinedAt);
        onMembers(members);
      },
      onError,
    );
  }

  function saveSetup(roomId, { boardSize, winningLines, answers }, phase) {
    return update(roomRef(roomId), {
      setup: { boardSize, winningLines, phase, boardRevision: 0 },
      answers,
    });
  }

  function resizeBoard(roomId, config, boardSize, winningLines) {
    return update(roomRef(roomId), {
      setup: {
        ...config,
        boardSize,
        winningLines,
        boardRevision: (config.boardRevision ?? 0) + 1,
      },
      boards: null,
    });
  }

  function saveBoard(roomId, revision, cells) {
    const filled = Object.entries(cells).filter(([, answer]) => typeof answer === "string");
    const answerCells = Object.fromEntries(
      filled.map(([cell, answer]) => [answer, cell]),
    );
    return set(child(roomRef(roomId), `boards/${uid}`), {
      revision,
      cells: Object.fromEntries(filled),
      answerCells,
    });
  }

  function watchOwnBoard(roomId, onBoard, onError) {
    return onValue(child(roomRef(roomId), `boards/${uid}`), (snapshot) => {
      onBoard(snapshot.val());
    }, onError);
  }

  function watchBoards(roomId, onBoards, onError) {
    return onValue(child(roomRef(roomId), "boards"), (snapshot) => {
      onBoards(snapshot.val() ?? {});
    }, onError);
  }

  async function startRound(roomId, revision, startingPlayerUid) {
    const changed = "棋盤完成狀況或遊戲設定已變更，請重新確認後再開局。";
    try {
      const result = await runTransaction(child(roomRef(roomId), "setup"), (config) => {
        if (config?.phase !== "arranging" || (config.boardRevision ?? 0) !== revision) {
          return;
        }
        return { ...config, phase: "playing", boardRevision: revision, startingPlayerUid };
      }, { applyLocally: false });
      if (!result.committed) throw new RoomError(changed);
    } catch (error) {
      if (String(error.code).toLowerCase() === "permission_denied") {
        throw new RoomError(changed);
      }
      throw error;
    }
  }

  function watchSetup(roomId, onSetup, onError) {
    return onValue(child(roomRef(roomId), "setup"), (snapshot) => {
      onSetup(snapshot.val());
    }, onError);
  }

  function watchAnswers(roomId, onAnswers, onError) {
    return onValue(child(roomRef(roomId), "answers"), (snapshot) => {
      const answers = [];
      snapshot.forEach((answer) => {
        answers.push(answer.val());
      });
      onAnswers(answers);
    }, onError);
  }

  return {
    createRoom, findRoom, joinRoom, watchMembers, saveSetup, watchSetup, watchAnswers,
    resizeBoard, saveBoard, watchOwnBoard, watchBoards,
    startRound,
  };
}
