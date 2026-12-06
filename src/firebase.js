import { initializeApp } from "firebase/app";
import { AppProtectionError, initializeAppProtection } from "./app-check.js";
import {
  browserLocalPersistence,
  browserSessionPersistence,
  connectAuthEmulator,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  signInWithPopup,
  indexedDBLocalPersistence,
  initializeAuth,
  signInAnonymously,
} from "firebase/auth";
import { connectDatabaseEmulator, getDatabase, get, ref } from "firebase/database";

const demoProjectId = "demo-dududuck-bingo";

export class FirebaseConfigError extends Error {}

function onlineRoomAccess(config, user, useEmulator, requestHeaders) {
  const configuredUrl = new URL(config.databaseURL);
  const origin = useEmulator ? "http://127.0.0.1:9000" : configuredUrl.origin;
  const namespace = configuredUrl.hostname.split(".")[0];

  function roomResource(roomId, token, path = "") {
    const url = new URL(`/rooms/${roomId}${path}.json`, origin);
    url.searchParams.set("auth", token);
    if (useEmulator) url.searchParams.set("ns", namespace);
    return url;
  }

  async function readRoomLifetime(roomId) {
    const token = await user.getIdToken();
    const protectionHeaders = await requestHeaders();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    const options = {
      headers: protectionHeaders,
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    };
    try {
      // The host identity is readable only while the room passes the server deadline.
      const [host, clock] = await Promise.all([
        fetch(roomResource(roomId, token, "/hostUid"), options),
        fetch(roomResource(roomId, token, "/setup/hostActivity"), options).catch(() => null),
      ]);
      if (host.status === 401 || host.status === 403) {
        const { error } = await host.json();
        if (typeof error === "string" && /permission[ _-]denied/i.test(error)) return { status: "closed" };
        throw new AppProtectionError("網站驗證或登入權限未通過，請確認後再試。");
      }
      if (!host.ok) return { status: "unknown" };
      const identity = await host.json();
      if (identity === null) return { status: "closed" };
      if (typeof identity !== "string" || !clock?.ok) return { status: "unknown" };
      const hostActivity = await clock.json();
      if (hostActivity !== null && typeof hostActivity !== "number") return { status: "unknown" };
      return { status: "active", hostActivity };
    } catch (error) {
      if (error instanceof AppProtectionError) throw error;
      return { status: "unknown" };
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }

  async function writeOnline(roomId, changes, checkConnection) {
    const token = await user.getIdToken();
    const protectionHeaders = await requestHeaders();
    checkConnection();
    const url = roomResource(roomId, token);

    // Fetch sends the operation once and leaves no write in the SDK's offline queue.
    const controller = new AbortController();
    const abort = () => controller.abort();
    window.addEventListener("offline", abort, { once: true });
    let response;
    try {
      response = await fetch(url, {
        method: changes === null ? "PUT" : "PATCH",
        body: JSON.stringify(changes === null ? { closed: true } : changes),
        headers: { "Content-Type": "application/json", ...protectionHeaders },
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
    } catch {
      throw new Error("無法確認房間最新進度。");
    } finally {
      window.removeEventListener("offline", abort);
    }
    if (response.status === 401 || response.status === 403) {
      throw Object.assign(new Error("無法變更房間的遊戲進度。"), { code: "permission_denied" });
    }
    if (!response.ok) throw new Error("無法確認房間最新進度。");
  }

  async function readLineRecords(roomId) {
    const token = await user.getIdToken();
    const headers = await requestHeaders();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(roomResource(roomId, token, "/lineRecords"), {
        headers, cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("無法下載紀錄，請確認房間有效並重新連線後再試。");
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  return { readRoomLifetime, writeOnline, readLineRecords };
}

async function loadHostingConfig() {
  const response = await fetch("/__/firebase/init.json");
  if (!response.ok) {
    throw new FirebaseConfigError("無法讀取 Firebase Hosting 設定。");
  }
  const config = await response.json();
  const databaseURL = import.meta.env.VITE_FIREBASE_DATABASE_URL?.trim() || config.databaseURL;
  const invalidUrl = "缺少有效的 Firebase Realtime Database 網址，請設定 VITE_FIREBASE_DATABASE_URL 後重新部署。";
  let parsed;
  try {
    parsed = new URL(databaseURL);
  } catch {
    throw new FirebaseConfigError(invalidUrl);
  }
  if (parsed.protocol !== "https:") throw new FirebaseConfigError(invalidUrl);
  return { ...config, databaseURL };
}

let connectionPromise;
let runtime;

export function connectFirebase() {
  connectionPromise ??= initializeFirebase().catch((error) => {
    connectionPromise = undefined;
    throw error;
  });
  return connectionPromise;
}

async function createRuntime() {
  const useEmulator = import.meta.env.MODE === "emulator";
  const config = useEmulator
    ? {
        apiKey: "demo-dududuck-bingo",
        projectId: demoProjectId,
        appId: "1:123456789:web:bingo-emulator",
        authDomain: `${demoProjectId}.firebaseapp.com`,
        databaseURL: `https://${demoProjectId}-default-rtdb.firebaseio.com`,
      }
    : await loadHostingConfig();

  const playerApp = initializeApp(config);
  const hostApp = initializeApp(config, "host");
  const [playerHeaders, hostHeaders] = await Promise.all([
    initializeAppProtection(playerApp, { useEmulator }),
    initializeAppProtection(hostApp, { useEmulator }),
  ]);
  const persistence = [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence];
  const playerAuth = initializeAuth(playerApp, { persistence });
  const hostAuth = initializeAuth(hostApp, { persistence });
  const playerDatabase = getDatabase(playerApp);
  const hostDatabase = getDatabase(hostApp);

  if (useEmulator) {
    for (const auth of [playerAuth, hostAuth]) {
      connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    }
    for (const database of [playerDatabase, hostDatabase]) {
      connectDatabaseEmulator(database, "127.0.0.1", 9000);
    }
  }

  return { config, useEmulator, playerHeaders, hostHeaders, playerAuth, hostAuth, playerDatabase, hostDatabase };
}

async function initializeFirebase() {
  runtime ??= await createRuntime();
  const { config, useEmulator, playerHeaders, hostHeaders, playerAuth, hostAuth, playerDatabase, hostDatabase } = runtime;

  await Promise.all([playerAuth.authStateReady(), hostAuth.authStateReady()]);
  const player = playerAuth.currentUser ?? (await signInAnonymously(playerAuth)).user;
  const roomId = new URLSearchParams(location.search).get("room");
  let useHost = !roomId && hostAuth.currentUser !== null;
  if (roomId && /^[A-Za-z0-9_-]{20}$/.test(roomId) && hostAuth.currentUser) {
    try {
      const hostUid = await get(ref(playerDatabase, `rooms/${roomId}/hostUid`));
      useHost = hostUid.val() === hostAuth.currentUser.uid;
    } catch {
      // 房間有效性由一般入房流程顯示。
    }
  }
  const database = useHost ? hostDatabase : playerDatabase;
  const user = useHost ? hostAuth.currentUser : player;

  return {
    database,
    user,
    signInHost: async () => {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      return signInWithPopup(hostAuth, provider, browserPopupRedirectResolver);
    },
    ...onlineRoomAccess(config, user, useEmulator, useHost ? hostHeaders : playerHeaders),
  };
}
