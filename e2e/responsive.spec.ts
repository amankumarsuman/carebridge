import { expect, test, type Page } from "@playwright/test";
import { PORTALS, expectNoHorizontalScroll, signIn } from "./helpers";

const VIEWPORTS = [
  { name: "mobile", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

/** Every portal build must carry the test banner, pinned to the very top and readable at every width. */
async function expectTestBanner(page: Page) {
  const banner = page.getByTestId("env-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("TEST ENVIRONMENT");
  await expect(banner).toContainText("fictional data only");
  const box = await banner.boundingBox();
  expect(box?.y, "banner is at the top of the page").toBeCloseTo(0, 0);
  const overflow = await banner.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow, "banner text is not clipped").toBeLessThanOrEqual(0);
}

for (const portal of PORTALS) {
  test.describe(`${portal.key} portal`, () => {
    test("login page is responsive", async ({ page }) => {
      await page.goto(`${portal.url}/login`);
      await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        await expectTestBanner(page);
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
        await expectTestBanner(page);
        await expectNoHorizontalScroll(page);
        await page.screenshot({
          path: `e2e/screenshots/${portal.key}-dashboard-${viewport.name}.png`,
          fullPage: true,
        });

        if (viewport.name === "desktop") {
          await expect(sidebar).toBeVisible();
          // The pinned sidebar starts below the banner and still fits the window.
          const bannerBox = await page.getByTestId("env-banner").boundingBox();
          const sidebarBox = await sidebar.boundingBox();
          expect(sidebarBox?.y ?? 0).toBeGreaterThanOrEqual((bannerBox?.height ?? 0) - 1);
          expect((sidebarBox?.y ?? 0) + (sidebarBox?.height ?? 0)).toBeLessThanOrEqual(801);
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
