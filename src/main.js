import QRCode from "qrcode";
import { onValue, ref } from "firebase/database";
import { createRetrySchedule } from "./retry-schedule.js";
import { AppProtectionError } from "./app-check.js";
import { connectFirebase, FirebaseConfigError } from "./firebase.js";
import { showGameSetup } from "./game-setup.js";
import { showLineAnnouncements } from "./line-announcements.js";
import { showLottery } from "./lottery-view.js";
import { showHostTemplates } from "./host-templates.js";
import { createTemplateStore } from "./template-store.js";
import { hasCompleteBoard, showPlayerBoard } from "./player-board.js";
import { showRoundCalls } from "./round-calls.js";
import { showRoundResults } from "./round-results.js";
import { showRoundStart } from "./round-start.js";
import { showRoomName } from "./room-name.js";
import {
  ClosedRoomError,
  createRoomService,
  DEFAULT_ROOM_NAME,
  eligibleRoomPlayers,
  MAX_NICKNAME_LENGTH,
  MAX_ROOM_NAME_LENGTH,
  RoomError,
} from "./rooms.js";
import "./styles.css";

const app = document.querySelector("#app");

function messageFor(error) {
  return error instanceof RoomError || error instanceof FirebaseConfigError || error instanceof AppProtectionError
    ? error.message
    : "目前無法連線，請稍後再試。";
}

function roomUrl(roomId) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("room", roomId);
  return url.href;
}

function showClosedRoom() {
  app.classList.remove("checking-room");
  app.innerHTML = '<h1>房間已關閉</h1><a>回首頁</a>';
  app.querySelector("a").href = location.pathname;
}

function roomVerificationFeedback() {
  const feedback = document.createElement("p");
  feedback.className = "room-verification";
  feedback.setAttribute("role", "status");
  feedback.textContent = "正在確認房間是否有效…";
  feedback.hidden = true;
  app.append(feedback);
  return (checking, state = {}) => {
    feedback.replaceChildren();
    const message = document.createElement("span");
    message.textContent = state.offline ? "目前離線，請保持此頁，連線恢復後會自動接續。"
      : state.denied ? "驗證未通過，請確認權限後重新進房。"
      : state.waiting ? "連線暫時無法確認，等待重試，請保持此頁。" : "正在確認房間是否有效…";
    feedback.append(message);
    if (state.retry) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "再試一次";
      button.disabled = state.disabled !== false;
      button.addEventListener("click", state.retry, { once: true });
      feedback.append(button);
    }
    feedback.hidden = !checking;
    app.classList.toggle("checking-room", checking);
  };
}

function showHome(service, session) {
  app.innerHTML = `
    <h1>${DEFAULT_ROOM_NAME}</h1>
    <button class="host-login" type="button">Google 登入房主</button>
    <p class="host-identity"></p>
    <label for="new-room-name">房間名稱</label>
    <input id="new-room-name" name="roomName" placeholder="${DEFAULT_ROOM_NAME}" maxlength="${MAX_ROOM_NAME_LENGTH}">
    <button class="create-room" type="button" disabled>建立房間</button>
    <p role="status" class="feedback"></p>
    <section class="host-templates" aria-label="房主模板">
      <p>登入已核准的房主帳號後，即可使用模板。</p>
    </section>
  `;

  const login = app.querySelector(".host-login");
  const identity = app.querySelector(".host-identity");
  const button = app.querySelector(".create-room");
  const status = app.querySelector("[role='status']");
  let templates;
  const googleUser = session.user.providerData.some(({ providerId }) => providerId === "google.com");
  if (googleUser) {
    identity.textContent = `房主帳號 ${session.user.email ?? ""}，UID ${session.user.uid}`;
    login.textContent = "切換房主帳號";
    service.canCreateRoom().then((allowed) => {
      button.disabled = !allowed;
      if (!allowed) status.textContent = "此帳號尚未獲准開房，請將 UID 提供給專案管理者。";
      else {
        templates = showHostTemplates(app.querySelector(".host-templates"),
          createTemplateStore(session.database, session.user.uid), messageFor);
      }
    }).catch((error) => { status.textContent = messageFor(error); });
  }
  login.addEventListener("click", async () => {
    login.disabled = true;
    try {
      await session.signInHost();
      location.reload();
    } catch (error) {
      status.textContent = error.code === "auth/popup-blocked"
        ? "瀏覽器封鎖登入視窗，請允許彈出視窗後再試。"
        : "Google 登入未完成，請再試一次。";
      login.disabled = false;
    }
  });
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "正在建立房間…";
    try {
      const room = await service.createRoom(templates?.selected(), app.querySelector("#new-room-name").value);
      templates?.stop();
      history.replaceState(null, "", roomUrl(room.id));
      showRoom(service, room);
    } catch (error) {
      status.textContent = messageFor(error);
      button.disabled = false;
    }
  });
}

function showJoin(service, room) {
  app.innerHTML = `
    <h1>加入賓果房間</h1>
    <form>
      <label for="nickname">暱稱</label>
      <input id="nickname" name="nickname" required autocomplete="nickname">
      <button type="submit">加入房間</button>
      <p role="status" class="feedback"></p>
    </form>
  `;

  const form = app.querySelector("form");
  const input = form.querySelector("input");
  const button = form.querySelector("button");
  const status = form.querySelector("[role='status']");
  input.maxLength = MAX_NICKNAME_LENGTH;

  function closeJoinView() {
    service.stopWatchingRoom(room.id);
    showClosedRoom();
  }
  service.watchRoomLifetime(room.id, {
    onClose: closeJoinView,
    onChecking: roomVerificationFeedback(),
    onError: (error) => { status.textContent = messageFor(error); },
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    status.textContent = "正在加入…";
    try {
      const joined = await service.joinRoom(room.id, input.value);
      if (!form.isConnected) return;
      service.stopWatchingRoom(room.id);
      showRoom(service, joined);
    } catch (error) {
      if (!form.isConnected) return;
      if (error instanceof ClosedRoomError) {
        closeJoinView();
        return;
      }
      status.textContent = messageFor(error);
      button.disabled = false;
    }
  });
}

function showRoom(service, room) {
  app.innerHTML = `
    <header>
      <h1>${DEFAULT_ROOM_NAME}</h1>
      <p class="room-role"></p>
    </header>
    <section class="share" hidden aria-label="邀請玩家">
      <h2>掃碼加入</h2>
      <img width="240" height="240" alt="加入房間的 QR Code" hidden>
      <a>房間加入網址</a>
      <button class="close-room" type="button" disabled>關閉房間</button>
      <dialog class="close-room-dialog" aria-label="關閉房間">
        <p class="close-room-description">關閉後會刪除遊戲資料。</p>
        <form method="dialog">
          <button value="cancel">取消</button>
          <button value="confirm">確認關房</button>
        </form>
      </dialog>
      <p role="status" class="close-room-feedback feedback"></p>
    </section>
    <section class="roster">
      <h2 id="roster-heading">入房名單</h2>
      <p class="roster-empty">等候玩家加入。</p>
      <ul aria-labelledby="roster-heading"></ul>
      <p role="status" class="feedback"></p>
    </section>
    <section class="round-start" aria-label="準備開局" hidden></section>
    <section class="round-status" aria-label="遊戲進度" hidden>
      <h2 class="round-heading">遊戲進行中</h2>
      <p class="round-role" aria-live="polite"></p>
      <p class="host-connection" role="status" hidden></p>
      <p class="line-marquee" role="status" aria-label="連線廣播" hidden></p>
      <div class="round-calls" hidden></div>
      <div class="round-results"></div>
      <button class="next-round" type="button" hidden>準備下一局</button>
      <p class="next-round-status feedback" role="status" hidden>連線廣播播完後即可準備下一局。</p>
    </section>
    <section class="player-board" aria-label="我的棋盤" hidden></section>
    <section class="game-setup" aria-label="遊戲設定"></section>
    <section class="lottery" aria-label="獎池與抽獎"></section>
  `;

  app.querySelector(".room-role").textContent = room.isHost
    ? "房主"
    : room.membership.nickname;
  const roomName = showRoomName(app.querySelector("header"), service, room, messageFor);

  function closeRoomView() {
    service.stopWatchingRoom(room.id);
    showClosedRoom();
  }

  const closeButton = app.querySelector(".close-room");

  if (room.isHost) {
    const share = app.querySelector(".share");
    const link = share.querySelector("a");
    const image = share.querySelector("img");
    const closeDialog = share.querySelector(".close-room-dialog");
    const closeFeedback = share.querySelector(".close-room-feedback");
    link.href = roomUrl(room.id);
    share.hidden = false;

    closeButton.addEventListener("click", async () => {
      if (lottery.hasLeaveWarning()) {
        const revision = settings?.boardRevision;
        if (await lottery.confirmLeave("關房") && revision === settings?.boardRevision) await closeCurrentRoom();
        return;
      }
      closeDialog.returnValue = "";
      closeDialog.showModal();
    });
    closeDialog.addEventListener("close", async () => {
      if (closeDialog.returnValue !== "confirm") return;
      if (lottery.hasLeaveWarning()) {
        closeFeedback.textContent = "獎池或中獎結果已變更，請重新確認發獎與未抽獎池後再關房。";
        return;
      }
      await closeCurrentRoom();
    });
    async function closeCurrentRoom() {
      closeButton.disabled = true;
      closeFeedback.textContent = "";
      try {
        await service.closeRoom(room.id);
        if (closeButton.isConnected) closeRoomView();
      } catch (error) {
        closeFeedback.textContent = messageFor(error);
        closeButton.disabled = hostConnected !== true;
      }
    }

    QRCode.toDataURL(link.href, {
      width: 240,
      errorCorrectionLevel: "M",
    }).then((source) => {
      image.src = source;
      image.hidden = false;
    }).catch(() => {
      app.querySelector("[role='status']").textContent =
        "無法顯示 QR Code。可以使用房間加入網址。";
    });
  }

  const roster = app.querySelector(".roster ul");
  const emptyRoster = app.querySelector(".roster-empty");
  const rosterStatus = app.querySelector(".roster [role='status']");
  const roundStatus = app.querySelector(".round-status");
  const roundHeading = roundStatus.querySelector(".round-heading");
  const roundRole = roundStatus.querySelector(".round-role");
  const hostConnection = roundStatus.querySelector(".host-connection");
  const nextRound = roundStatus.querySelector(".next-round");
  const nextRoundStatus = roundStatus.querySelector(".next-round-status");
  let announcementsPending = false;
  let preparingNextRound = false;

  function renderNextRound() {
    nextRound.disabled = announcementsPending || preparingNextRound;
    nextRoundStatus.hidden = nextRound.hidden || !announcementsPending;
  }

  nextRound.addEventListener("click", async () => {
    if (nextRound.hidden || nextRound.disabled) return;
    const revision = settings?.boardRevision;
    if (!await lottery.confirmLeave("準備下一局") || revision !== settings?.boardRevision) return;
    preparingNextRound = true;
    renderNextRound();
    try {
      await service.prepareNextRound(room.id, settings);
    } catch (error) {
      showRosterError(error);
    } finally {
      preparingNextRound = false;
      renderNextRound();
    }
  });
  const roundStart = room.isHost
    ? showRoundStart(app.querySelector(".round-start"), service, room, messageFor)
    : null;
  const playerBoard = showPlayerBoard(app.querySelector(".player-board"), service, room, messageFor, (participates) => {
    roundRole.textContent = participates === null || (room.isHost && !participates)
      ? ""
      : participates ? "你正在參賽。" : "你正在旁觀本局。";
  });
  let members = [];
  let boards = {};
  let settings;
  let answers;
  let calls = [];
  let firstWinners;
  let finish;
  let hostConnected;
  let lotteryProblems = [];
  const lottery = showLottery(app.querySelector(".lottery"), service, room, messageFor, (problems) => {
    lotteryProblems = problems;
    roundStart?.(settings, eligibleRoomPlayers(room, settings, members), boards, lotteryProblems);
  });
  const lineAnnouncements = showLineAnnouncements(
    roundStatus.querySelector(".line-marquee"), service, room, showRosterError, (pending) => {
      announcementsPending = pending;
      renderNextRound();
    },
  );
  const roundResults = showRoundResults(roundStatus.querySelector(".round-results"));
  let roundCalls;
  roundCalls = showRoundCalls(roundStatus.querySelector(".round-calls"), service, room, messageFor, (value) => {
    calls = value;
    renderRound();
  });

  function renderRound() {
    const completed = finish && finish.revision === settings?.boardRevision ? finish : null;
    const sequence = calls.at(-1)?.sequence ?? 0;
    const showFinished = completed !== null && completed.sequence <= sequence;
    roundStatus.hidden = settings?.phase !== "playing";
    roundHeading.textContent = showFinished ? "遊戲已結束" : "遊戲進行中";
    roundRole.hidden = showFinished;
    nextRound.hidden = !room.isHost || !showFinished;
    hostConnection.hidden = showFinished || hostConnected !== false;
    hostConnection.textContent = room.isHost
      ? "你已離線，重新連線後可接續叫號。"
      : "房主已離線，叫號暫停。";
    roundCalls?.(settings, answers, completed, hostConnected === true);
    playerBoard(settings, answers, calls);
    lineAnnouncements(settings, calls);
    roundResults(settings, eligibleRoomPlayers(room, settings, members), sequence, firstWinners, completed);
    lottery.update(settings, completed, hostConnected === true);
  }

  function renderRoster() {
    const players = eligibleRoomPlayers(room, settings, members);
    emptyRoster.hidden = players.length > 0;
    roster.replaceChildren(...players.map(({ uid, nickname }) => {
      const item = document.createElement("li");
      item.textContent = nickname;
      if (room.isHost && settings?.phase === "arranging") {
        item.textContent += hasCompleteBoard(settings, boards[uid]) ? " 已填滿" : " 尚未填滿";
      }
      if (room.isHost && settings?.phase === "playing") {
        item.textContent += hasCompleteBoard(settings, boards[uid]) ? " 參賽" : " 旁觀";
      }
      return item;
    }));
    roundStart?.(settings, players, boards, lotteryProblems);
  }

  function showRosterError(error) {
    rosterStatus.textContent = messageFor(error);
  }

  service.watchRoomLifetime(room.id, {
    onClose: closeRoomView,
    onChecking: roomVerificationFeedback(),
    onError: showRosterError,
  });

  service.watchMembers(room.id, (value) => {
    members = value;
    renderRoster();
    renderRound();
  }, showRosterError);

  service.watchFirstWinners(room.id, (value) => {
    firstWinners = value;
    renderRound();
  }, showRosterError);

  service.watchFinish(room.id, (value) => {
    finish = value;
    renderRound();
  }, showRosterError);

  if (room.isHost) {
    service.connectHost(room.id, (value) => {
      hostConnected = value;
      closeButton.disabled = !value;
      roomName.setConnected(value);
      renderRound();
    }, showRosterError);
    service.watchBoards(room.id, (value) => {
      boards = value;
      renderRoster();
    }, showRosterError);
  } else {
    service.watchHostPresence(room.id, (value) => {
      hostConnected = value;
      renderRound();
    }, showRosterError);
  }

  showGameSetup(app.querySelector(".game-setup"), service, room, messageFor, (config, nextAnswers) => {
    settings = config;
    answers = nextAnswers;
    renderRoster();
    renderRound();
  });
}

async function openApp() {
  const session = await connectFirebase();
  const { database, user, readRoomLifetime, writeOnline, readOnline } = session;
  observeConnection(database);
  const service = createRoomService(database, user.uid, { readRoomLifetime, writeOnline, readOnline });
  const roomId = new URLSearchParams(location.search).get("room");

  if (roomId === null) {
    showHome(service, session);
    return;
  }

  const room = await service.findRoom(roomId);
  if (room.isHost || room.membership) {
    showRoom(service, room);
  } else {
    showJoin(service, room);
  }
}

let connectionDatabase;

function observeConnection(database) {
  if (connectionDatabase === database) return;
  connectionDatabase = database;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.className = "connection-status";
  app.before(status);
  let connected = false;
  let interrupted = false;
  function render() {
    if (connected && navigator.onLine) {
      status.textContent = interrupted ? "連線已恢復。" : "";
      status.hidden = !interrupted;
    } else {
      interrupted = true;
      status.hidden = false;
      status.textContent = navigator.onLine
        ? "正在重新連線，請保持此頁。" : "目前離線，請保持此頁，連線恢復後會自動接續。";
    }
  }
  const unsubscribe = onValue(ref(database, ".info/connected"), (snapshot) => {
    connected = snapshot.val() === true;
    render();
  });
  window.addEventListener("online", render);
  window.addEventListener("offline", render);
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    unsubscribe();
    window.removeEventListener("online", render);
    window.removeEventListener("offline", render);
    status.remove();
  }, { once: true });
}

const startupRetry = createRetrySchedule("startup");
let starting = false;
let started = false;
let startupHalted = false;
let startupTimer;

async function startApp() {
  if (starting || started || startupHalted) return;
  clearTimeout(startupTimer);
  if (startupRetry.remaining() > 0) {
    const status = app.querySelector("[role='status']");
    if (status) status.textContent = "正在等待重新連線，請保持此頁。";
    startupTimer = setTimeout(startApp, startupRetry.remaining());
    return;
  }
  starting = true;
  startupRetry.defer();
  const status = app.querySelector("[role='status']");
  if (status) status.textContent = "正在連線，請保持此頁，稍後會自動接續。";
  try {
    await openApp();
    started = true;
    startupRetry.reset();
  } catch (error) {
    showStartupError(error);
  } finally {
    starting = false;
  }
}

function showStartupError(error) {
  if (error instanceof ClosedRoomError) {
    startupHalted = true;
    startupRetry.reset();
    showClosedRoom();
    return;
  }
  const status = app.querySelector("[role='status']") ?? document.createElement("p");
  if (!status.isConnected) app.append(status);
  status.textContent = messageFor(error);
  if (error instanceof FirebaseConfigError || error instanceof AppProtectionError || /app-check|permission|unauthorized/i.test(error.code ?? "")) {
    startupHalted = true;
    clearTimeout(startupTimer);
    return;
  }
  const delay = startupRetry.defer();
  app.querySelector(".startup-retry")?.remove();
  const button = document.createElement("button");
  button.type = "button";
  button.className = "startup-retry";
  button.textContent = "重新連線";
  button.disabled = true;
  status.after(button);
  startupTimer = setTimeout(() => {
    button.disabled = false;
    void startApp();
  }, delay);
  button.addEventListener("click", () => {
    button.remove();
    void startApp();
  }, { once: true });
}

void startApp();
window.addEventListener("online", () => { void startApp(); });
