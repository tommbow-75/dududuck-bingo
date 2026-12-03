import { child, onValue, ref } from "firebase/database";

const roomIdleLimit = 3 * 60 * 60 * 1000;

export function observeRoomLifetime(database, room, readCurrent, { onClose, onChecking, onError }) {
  let createdAt;
  let hostActivity;
  let serverOffset;
  let timer;
  let closed = false;
  let stopped = false;
  let checking = false;

  function remainingTime() {
    return (hostActivity ?? createdAt) + roomIdleLimit - (Date.now() + serverOffset);
  }

  function checkDeadline() {
    clearTimeout(timer);
    if (stopped || closed) return;
    if (createdAt === null) {
      close();
      return;
    }
    if (checking || createdAt === undefined || hostActivity === undefined || serverOffset === undefined) return;

    const remaining = remainingTime();
    if (remaining <= 0) {
      void verifyDeadline();
    } else {
      onChecking(false);
      timer = setTimeout(checkDeadline, remaining);
    }
  }

  async function verifyDeadline() {
    checking = true;
    onChecking(true);
    let current;
    try {
      current = await readCurrent();
    } catch {
      current = null;
    }
    checking = false;
    if (stopped || closed) return;
    if (!current) {
      close();
      return;
    }
    if (typeof current.hostActivity === "number" && current.hostActivity > (hostActivity ?? 0)) {
      hostActivity = current.hostActivity;
    }
    if (remainingTime() > 0) {
      checkDeadline();
    } else {
      // The browser's clock can reach the estimated deadline just before the server.
      timer = setTimeout(checkDeadline, 500);
    }
  }

  function close() {
    closed = true;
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

  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const unsubscribe of subscribers) unsubscribe();
    document.removeEventListener("visibilitychange", checkWhenVisible);
  };
}
