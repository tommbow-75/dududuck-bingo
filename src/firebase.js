import { initializeApp } from "firebase/app";
import {
  connectAuthEmulator,
  getAuth,
  signInAnonymously,
} from "firebase/auth";
import { connectDatabaseEmulator, getDatabase } from "firebase/database";

const demoProjectId = "demo-dududuck-bingo";

async function loadHostingConfig() {
  const response = await fetch("/__/firebase/init.json");
  if (!response.ok) {
    throw new Error("無法讀取 Firebase Hosting 設定。");
  }
  return response.json();
}

export async function connectFirebase() {
  const useEmulator = import.meta.env.MODE === "emulator";
  const config = useEmulator
    ? {
        apiKey: "demo-dududuck-bingo",
        projectId: demoProjectId,
        databaseURL: `https://${demoProjectId}-default-rtdb.firebaseio.com`,
      }
    : await loadHostingConfig();

  const app = initializeApp(config);
  const auth = getAuth(app);
  const database = getDatabase(app);

  if (useEmulator) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", {
      disableWarnings: true,
    });
    connectDatabaseEmulator(database, "127.0.0.1", 9000);
  }

  await auth.authStateReady();
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;

  return { database, user };
}
