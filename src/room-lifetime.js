import { child, onValue, ref } from "firebase/database";

const roomIdleLimit = 3 * 60 * 60 * 1000;

export function observeRoomLifetime(database, room, onClose, onError) {
  let createdAt;
  let hostActivity;
  let serverOffset;
  let timer;
  let closed = false;
  let stopped = false;

  function checkDeadline() {
    clearTimeout(timer);
    if (closed) return;
    if (createdAt === null) {
      close();
      return;
    }
    if (createdAt === undefined || hostActivity === undefined || serverOffset === undefined) return;

    const deadline = (hostActivity ?? createdAt) + roomIdleLimit;
    const remaining = deadline - (Date.now() + serverOffset);
    if (remaining <= 0) {
      close();
    } else {
      timer = setTimeout(checkDeadline, remaining);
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
