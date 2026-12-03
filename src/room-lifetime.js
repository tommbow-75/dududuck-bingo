import { child, onValue, ref } from "firebase/database";
import { createRetrySchedule } from "./retry-schedule.js";
import { AppProtectionError } from "./app-check.js";

const roomIdleLimit = 3 * 60 * 60 * 1000;

export function observeRoomLifetime(database, room, readCurrent, { onClose, onChecking, onError }) {
  let createdAt;
  let hostActivity;
  let serverOffset;
  let timer;
  let closed = false;
  let stopped = false;
  let checking = false;
  let awaitingServer = false;
  let denied = false;
  const retry = createRetrySchedule(`room:${room.key}`);

  function scheduleRetry() {
    const remaining = retry.remaining();
    onChecking(true, { waiting: true, retry: checkDeadline });
    timer = setTimeout(checkDeadline, Math.max(remaining, 1));
  }

  function remainingTime() {
    return (hostActivity ?? createdAt) + roomIdleLimit - (Date.now() + serverOffset);
  }

  function checkDeadline() {
    if (stopped || closed) return;
    if (createdAt === null) {
      close();
      return;
    }
    if (denied) return;
    clearTimeout(timer);
    if (checking || createdAt === undefined || hostActivity === undefined || serverOffset === undefined) return;

    const remaining = remainingTime();
    if (awaitingServer || remaining <= 0) {
      if (!navigator.onLine) {
        onChecking(true, { offline: true });
        return;
      }
      if (retry.remaining() > 0) scheduleRetry();
      else void verifyDeadline();
    } else {
      onChecking(false);
      timer = setTimeout(checkDeadline, remaining);
    }
  }

  async function verifyDeadline() {
    checking = true;
    awaitingServer = true;
    onChecking(true);
    retry.reserve();
    let current;
    try {
      current = await readCurrent();
    } catch (error) {
      if (stopped || closed) return;
      if (error instanceof AppProtectionError || /app-check|permission|unauthorized/i.test(error.code ?? "")) {
        denied = true;
        onError(error);
        onChecking(true, { denied: true });
        timer = setTimeout(() => {
          if (stopped || closed) return;
          onChecking(true, { denied: true, disabled: false, retry: () => {
            denied = false;
            checkDeadline();
          } });
        }, 30_000);
        checking = false;
        return;
      }
      current = { status: "unknown" };
    }
    checking = false;
    if (stopped || closed) return;
    if (current.status === "closed") {
      close();
      return;
    }
    if (current.status === "unknown") {
      retry.defer();
      scheduleRetry();
      return;
    }
    if (typeof current.hostActivity === "number" && current.hostActivity > (hostActivity ?? 0)) {
      hostActivity = current.hostActivity;
    }
    if (remainingTime() > 0) {
      retry.reset();
      awaitingServer = false;
      checkDeadline();
    } else {
      // The browser's clock can reach the estimated deadline just before the server.
      retry.defer();
      scheduleRetry();
    }
  }

  function close() {
    closed = true;
    retry.reset();
    queueMicrotask(() => { if (!stopped) onClose(); });
  }

  const subscribers = [
    onValue(child(room, "createdAt"), (snapshot) => {
      createdAt = snapshot.val();
      checkDeadline();
    }, onError),
    onValue(child(room, "setup/hostActivity"), (snapshot) => {
      hostActivity = snapshot.val();
      checkDeadline();
    }, onError),
    onValue(ref(database, ".info/serverTimeOffset"), (snapshot) => {
      serverOffset = snapshot.val() ?? 0;
      checkDeadline();
    }),
  ];

  function checkWhenVisible() {
    if (!document.hidden) checkDeadline();
  }
  document.addEventListener("visibilitychange", checkWhenVisible);
  window.addEventListener("online", checkDeadline);
  window.addEventListener("offline", checkDeadline);

  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const unsubscribe of subscribers) unsubscribe();
    document.removeEventListener("visibilitychange", checkWhenVisible);
    window.removeEventListener("online", checkDeadline);
    window.removeEventListener("offline", checkDeadline);
  };
}
