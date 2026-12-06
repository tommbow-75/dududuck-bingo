import { expect, test } from "@playwright/test";
import { build, preview } from "vite";
import { signInHost } from "./room-helpers.js";

async function startProtectedPreview(directory) {
  await build({
    configFile: false, mode: "emulator",
    define: { "import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY": JSON.stringify("test-site-key") },
    build: { outDir: directory, emptyOutDir: true },
  });
  return preview({ configFile: false, build: { outDir: directory }, preview: { host: "127.0.0.1", port: 0 } });
}

async function mockAttestation(page, { deny = false } = {}) {
  await page.addInitScript(() => {
    const callbacks = [];
    self.grecaptcha = {
      enterprise: {
        ready: (callback) => callback(),
        render: (element, options) => {
          callbacks.push(options.callback);
          return callbacks.length - 1;
        },
        execute: async (widgetId) => {
          callbacks[widgetId]();
          return "test-recaptcha-proof";
        },
      },
    };
  });
  let exchanges = 0;
  await page.route(/^https:\/\/(?:content-)?firebaseappcheck\.googleapis\.com\//, (route) => {
    exchanges += 1;
    return route.fulfill({
      status: deny ? 403 : 200,
      json: deny ? { error: { message: "denied" } } : {
        token: exchanges <= 2 ? "test-app-check-token" : "rotated-app-check-token",
        ttl: "3600s",
      },
    });
  });
}

test("正式部署缺少 App Check 設定時顯示可理解的設定提示", async ({ page }) => {
  await build({ configFile: false, build: { outDir: "dist/app-check-missing", emptyOutDir: true } });
  const server = await preview({ configFile: false, build: { outDir: "dist/app-check-missing" }, preview: { host: "127.0.0.1", port: 0 } });
  try {
    await page.route("**/__/firebase/init.json", (route) => route.fulfill({ json: {
      projectId: "demo-dududuck-bingo", apiKey: "demo-dududuck-bingo",
      appId: "1:123456789:web:bingo", databaseURL: "https://demo-dududuck-bingo-default-rtdb.firebaseio.com",
    } }));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
    await expect(page.getByRole("status")).toContainText("缺少 App Check 網站金鑰");
  } finally {
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
});

test("App Check 驗證通過後，REST 關房與期限核對都帶上驗證憑證", async ({ page }) => {
  test.setTimeout(60_000);
  const server = await startProtectedPreview("dist/app-check-rest");
  try {
    // 必須在頁面建立期限計時器前接管時鐘，避免混用原生與受控計時器。
    await page.clock.install();
    await mockAttestation(page);
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    await page.goto(origin);
    await signInHost(page);
    await page.getByRole("button", { name: "建立房間", exact: true }).click();
    await expect(page.getByRole("link", { name: "房間加入網址" })).toBeVisible();
    await expect(page.getByRole("button", { name: "關閉房間", exact: true })).toBeEnabled();
    const closeRequest = page.waitForRequest((request) => request.method() === "PUT" && request.url().includes("/rooms/"));
    await page.getByRole("button", { name: "關閉房間", exact: true }).click();
    await page.getByRole("button", { name: "確認關房" }).click();
    expect((await closeRequest).headers()["x-firebase-appcheck"]).toBe("test-app-check-token");
    await expect(page.getByRole("heading", { name: "房間已關閉" })).toBeVisible();
    await page.goto(origin);
    await signInHost(page);
    await page.getByRole("button", { name: "建立房間", exact: true }).click();
    await expect(page.getByRole("link", { name: "房間加入網址" })).toBeVisible();
    // 房主連線註冊完成後，才快轉已建立的房間期限計時。
    await expect(page.getByRole("button", { name: "關閉房間", exact: true })).toBeEnabled();
    const lifetimeRequest = page.waitForRequest((request) => request.url().includes("/hostUid.json"));
    await page.clock.fastForward(3 * 60 * 60 * 1000 + 1_000);
    expect((await lifetimeRequest).headers()["x-firebase-appcheck"]).toBe("rotated-app-check-token");
  } finally {
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
});

test("App Check 拒絕驗證時停止初始化並顯示稍候重試", async ({ page }) => {
  const server = await startProtectedPreview("dist/app-check-denied");
  try {
    await mockAttestation(page, { deny: true });
    let attempts = 0;
    page.on("request", (request) => { if (request.url().includes("firebaseappcheck.googleapis.com")) attempts += 1; });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
    await expect(page.getByRole("status")).toHaveText("網站驗證暫時無法完成，請稍候再試。");
    await expect(page.getByRole("button", { name: "建立房間" })).toHaveCount(0);
    expect(attempts).toBe(2);
    await page.clock.install();
    await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
    await page.clock.fastForward(35_000);
    await expect(page.getByRole("status")).toHaveText("網站驗證暫時無法完成，請稍候再試。");
    expect(attempts).toBe(2);
  } finally {
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
});
