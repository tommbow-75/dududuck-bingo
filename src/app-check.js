import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";

export class AppProtectionError extends Error {}

const protections = new WeakMap();

export async function initializeAppProtection(app, { useEmulator }) {
  const existing = protections.get(app);
  if (existing) {
    await existing();
    return existing;
  }
  const siteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY?.trim();
  if (useEmulator && !siteKey) return async () => ({});
  if (!siteKey) {
    throw new AppProtectionError("缺少 App Check 網站金鑰，請設定 VITE_FIREBASE_APPCHECK_SITE_KEY 後重新部署。");
  }
  if (!app.options.appId) {
    throw new AppProtectionError("缺少 Firebase 網頁應用程式 ID，請檢查 Hosting 設定。");
  }

  const debugMode = import.meta.env.MODE === "appcheck-debug";
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (debugMode) {
    if (!loopback) throw new AppProtectionError("App Check 本機除錯版本只允許在本機執行。");
    const debugToken = sessionStorage.getItem("bingo:appcheck-debug-token");
    if (!debugToken) throw new AppProtectionError("請先為本機測試提供已註冊的 App Check 除錯憑證。");
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
  } else if (self.FIREBASE_APPCHECK_DEBUG_TOKEN) {
    throw new AppProtectionError("正式網站不能使用 App Check 除錯憑證。");
  }

  const protection = initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(siteKey),
    isTokenAutoRefreshEnabled: true,
  });
  let retryAfter = 0;
  async function requestHeaders() {
    if (Date.now() < retryAfter) {
      throw new AppProtectionError("網站驗證暫時無法完成，請稍候再試。");
    }
    let timeout;
    try {
      const timeoutResult = new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error("App Check verification timed out")), 15_000);
      });
      const { token } = await Promise.race([getToken(protection), timeoutResult]);
      return { "X-Firebase-AppCheck": token };
    } catch {
      retryAfter = Date.now() + 30_000;
      throw new AppProtectionError("網站驗證暫時無法完成，請稍候再試。");
    } finally {
      clearTimeout(timeout);
    }
  }
  protections.set(app, requestHeaders);
  await requestHeaders();
  return requestHeaders;
}
