import { expect, test } from "@playwright/test";
import { PORTALS, expectNoHorizontalScroll, signIn } from "./helpers";

const VIEWPORTS = [
  { name: "mobile", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

for (const portal of PORTALS) {
  test.describe(`${portal.key} portal`, () => {
    test("login page is responsive", async ({ page }) => {
      await page.goto(`${portal.url}/login`);
      await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        await expectNoHorizontalScroll(page);
        await page.screenshot({ path: `e2e/screenshots/${portal.key}-login-${viewport.name}.png` });
      }
    });

    test("dashboard shell adapts from phone to desktop", async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, portal);
      await expect(page.getByRole("heading", { level: 1, name: /Welcome back/ })).toBeVisible();
      await expect(page.getByText("Demo data:")).toBeVisible();

      const sidebar = page.locator("#app-sidebar");
      const menuButton = page.getByRole("button", { name: "Open navigation menu" });
      const nav = page.getByRole("navigation", { name: "Main navigation" });

      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        await expect(page.locator(".cb-stat").first()).toBeVisible();
        await expectNoHorizontalScroll(page);
        await page.screenshot({
          path: `e2e/screenshots/${portal.key}-dashboard-${viewport.name}.png`,
          fullPage: true,
        });

        if (viewport.name === "desktop") {
          await expect(sidebar).toBeVisible();
          await expect(menuButton).toBeHidden();
          for (const label of portal.nav)
            await expect(nav.getByRole("link", { name: label })).toBeVisible();
        } else {
          // Below 60rem the sidebar becomes an off-canvas drawer.
          await expect(sidebar).toBeHidden();
          await expect(menuButton).toBeVisible();
          const box = await menuButton.boundingBox();
          expect(box?.height ?? 0, "touch target height").toBeGreaterThanOrEqual(44);
          expect(box?.width ?? 0, "touch target width").toBeGreaterThanOrEqual(44);

          await menuButton.click();
          await expect(sidebar).toBeVisible();
          await page.screenshot({
            path: `e2e/screenshots/${portal.key}-drawer-${viewport.name}.png`,
          });
          await page.keyboard.press("Escape");
          await expect(sidebar).toBeHidden();
        }
      }

      // Phones stack table rows into labelled blocks instead of scrolling sideways.
      await page.setViewportSize({ width: 375, height: 812 });
      const firstCell = page.locator(".cb-table tbody td").first();
      await expect(firstCell).toHaveCSS("display", "flex");
      expect(await firstCell.getAttribute("data-label")).toBeTruthy();
    });
  });
}
