import { expect } from "@playwright/test";

export async function openRoom(page) {
  await page.goto("/");
  await page.getByRole("button", { name: "建立房間" }).click();

  const roomLink = page.getByRole("link", { name: "房間加入網址" });
  await expect(roomLink).toHaveAttribute("href", /\?room=[^&]+$/);
  return roomLink;
}
