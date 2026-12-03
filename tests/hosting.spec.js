import { expect, test } from "@playwright/test";
import { build, preview } from "vite";

test("Hosting 設定省略資料庫網址時仍能以部署環境指定網址開啟首頁", async ({ page }) => {
  const buildDirectory = "dist/hosting-test";
  await build({
    configFile: false,
    define: {
      "import.meta.env.VITE_FIREBASE_DATABASE_URL": JSON.stringify(
        "https://demo-dududuck-bingo-default-rtdb.firebaseio.com",
      ),
    },
    build: { outDir: buildDirectory, emptyOutDir: true },
  });
  const server = await preview({
    configFile: false,
    build: { outDir: buildDirectory },
    preview: { host: "127.0.0.1", port: 0 },
  });
  try {
    await page.route("**/__/firebase/init.json", (route) => route.fulfill({
      json: { projectId: "demo-dududuck-bingo", apiKey: "demo-dududuck-bingo" },
    }));
    await page.route(/^https:\/\/identitytoolkit\.googleapis\.com\/v1\/accounts:(signUp|lookup)\?/, async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: `http://127.0.0.1:9099/${url.hostname}${url.pathname}${url.search}` });
      await route.fulfill({ response, headers: { "Access-Control-Allow-Origin": "*" } });
    });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
    await expect(page.getByRole("button", { name: "建立房間" })).toBeVisible();
  } finally {
    await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
  }
});
