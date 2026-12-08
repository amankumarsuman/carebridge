import { expect, test } from "@playwright/test";
import { PORTALS, demoPassword, expectNoHorizontalScroll, signIn } from "./helpers";

const physician = PORTALS.find((p) => p.key === "physician")!;
const patient = PORTALS.find((p) => p.key === "patient")!;

test("rejects a wrong password with a readable message", async ({ page }) => {
  await signIn(page, patient, patient.email, "definitely-wrong-password");
  await expect(page.getByRole("alert")).toHaveText("The email or password is incorrect.");
});

test("blocks an account from a portal it has no role for", async ({ page }) => {
  await signIn(page, physician, patient.email);
  await expect(page.getByRole("alert")).toHaveText(
    "This account does not have access to this portal.",
  );
});

test("keeps the session across reloads, switches organization, and signs out", async ({ page }) => {
  await signIn(page, physician);
  await expect(
    page.getByRole("heading", { level: 1, name: /Welcome back, Dr\. Daniel Alvarez/ }),
  ).toBeVisible();

  // The access token lives in memory, so a reload proves the httpOnly refresh cookie restores the session.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: /Welcome back/ })).toBeVisible();

  const orgSelect = page.getByLabel("Organization");
  await expect(orgSelect).toBeVisible(); // two memberships
  await orgSelect.selectOption({ label: "Northgate Medical Centre" });
  await expect(page.getByText("Overview for Northgate Medical Centre")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible(); // cookie revoked
});

test("redirects signed-out visitors to login", async ({ page }) => {
  await page.goto(`${physician.url}/patients`);
  await expect(page).toHaveURL(/\/login$/);
});

test("renders in Arabic with a right-to-left layout and no overflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, patient);
  await expect(page.getByRole("heading", { level: 1, name: /Welcome back/ })).toBeVisible();
  await page.getByLabel("Language").selectOption("ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expectNoHorizontalScroll(page);

  await page.getByRole("button", { name: "فتح قائمة التنقل" }).click();
  const sidebarBox = await page.locator("#app-sidebar").boundingBox();
  // In RTL the drawer opens from the right edge.
  expect((sidebarBox?.x ?? 0) + (sidebarBox?.width ?? 0)).toBeGreaterThan(370);
  await page.screenshot({ path: "e2e/screenshots/patient-drawer-rtl-mobile.png" });
  expect(demoPassword()).toBeTruthy();
});

test("unknown routes show the in-shell not-found page", async ({ page }) => {
  await signIn(page, patient);
  await expect(page.getByRole("heading", { level: 1, name: /Welcome back/ })).toBeVisible();
  await page.goto(`${patient.url}/nothing-here`);
  await expect(page.getByText("Page not found")).toBeVisible();
});
