import { expect, test, type Page } from "@playwright/test";
import {
  PORTALS,
  adminPassword,
  demoPassword,
  domain,
  expectNoHorizontalScroll,
  findDemoPatient,
  newPerson,
  otpFor,
  registerViaApi,
  signIn,
} from "./helpers";

/** Signs in and waits for the dashboard, so the next navigation cannot interrupt the login. */
async function signInAs(page: Page, portal: (typeof PORTALS)[number], email: string) {
  await signIn(page, portal, email);
  await expect(page.getByRole("heading", { level: 1, name: /Welcome back/ })).toBeVisible();
}

const physicianPortal = PORTALS.find((p) => p.key === "physician")!;
const patientPortal = PORTALS.find((p) => p.key === "patient")!;
const adminPortal = PORTALS.find((p) => p.key === "super_admin")!;

const reception = `reception@${domain}`;
const asReception = { email: reception, portal: "physician" };

async function fillRegistrationForm(page: Page, person: ReturnType<typeof newPerson>) {
  const form = page.locator("section", { has: page.getByRole("heading", { name: "New patient" }) });
  await form.getByLabel("First name").fill(person.firstName);
  await form.getByLabel("Last name").fill(person.lastName);
  await form.getByLabel("Date of birth").fill(person.dateOfBirth);
  await form.getByLabel("Gender", { exact: true }).selectOption(person.gender);
  await form.getByLabel("Mobile number").fill(person.mobile);
  await form.getByLabel("Address line 1").fill("1 Test Road");
  await form.getByLabel("City").fill("Springfield");
  await form.getByLabel("District").fill("Sangamon");
  await form.getByLabel("State").fill("Illinois");
  await form.getByLabel("Country (2-letter code)").fill("US");
  await form.getByLabel("PIN / postal code").fill("62701");
  await form.getByLabel(/privacy notice/).check();
  return form;
}

test.describe.serial("clinic staff", () => {
  test("a receptionist registers a patient, who gets a permanent ID and an organization MRN but no clinical access", async ({
    page,
  }) => {
    const person = newPerson();
    await signInAs(page, physicianPortal, reception);
    await expect(page.getByRole("heading", { level: 1, name: /Welcome back/ })).toBeVisible();
    await page.getByRole("link", { name: "Patients" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Patients" })).toBeVisible();
    await page.getByRole("link", { name: "Register patient" }).click();

    const form = await fillRegistrationForm(page, person);
    await form.getByRole("button", { name: "Register patient" }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: `${person.firstName} ${person.lastName}` }),
    ).toBeVisible();
    await expect(page.getByText(/^PAT-\d{4}-\d{6}$/).first()).toBeVisible();
    await expect(page.getByText(/^RIVERSIDE-CLINIC-\d{6}$/).first()).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(11);

    await page.getByRole("tab", { name: "Medical history" }).click();
    await expect(page.getByText("Restricted")).toBeVisible();
    await page.getByRole("tab", { name: "Documents" }).click();
    await expect(page.getByText("Restricted")).toBeVisible();
    await page.getByRole("tab", { name: "Prescriptions" }).click();
    await expect(page.getByText("Restricted")).toBeVisible(); // no invented clinical history either

    // The new patient is findable by ID from the list.
    const code =
      (await page
        .getByText(/^PAT-\d{4}-\d{6}$/)
        .first()
        .textContent()) ?? "";
    await page
      .getByRole("link", { name: /Patients/ })
      .first()
      .click();
    await page.getByLabel("Search").fill(code);
    await expect(
      page.getByRole("table", { name: "Patients" }).getByRole("link", { name: code }),
    ).toBeVisible();
    await expect(page.getByRole("table", { name: "Patients" }).getByRole("row")).toHaveCount(2); // header + one match
  });

  test("the list searches, filters, sorts and paginates", async ({ page, request }) => {
    // Enough patients for a second page of 10.
    for (let i = 0; i < 9; i++) await registerViaApi(request);
    await signInAs(page, physicianPortal, reception);
    await page.getByRole("link", { name: "Patients" }).first().click();
    const table = page.getByRole("table", { name: "Patients" });
    await expect(table).toBeVisible();

    await page.getByLabel("Per page").selectOption("10");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText(/Showing 11–/)).toBeVisible();
    await page.getByRole("button", { name: "Previous" }).click();

    await page.getByLabel("Search").fill("okafor");
    await expect(table.getByRole("link", { name: "Maya Okafor" }).first()).toBeVisible();
    await expect(table.getByRole("row")).toHaveCount(2);
    await page.getByLabel("Search").fill("");

    await page.getByLabel("Gender", { exact: true }).selectOption("male");
    await expect(table.getByRole("cell", { name: "Male" }).first()).toBeVisible();
    await expect(table.getByRole("cell", { name: "Female" })).toHaveCount(0);

    await page.getByRole("button", { name: "Patient name" }).click();
    await expect(page.getByRole("button", { name: "Patient name" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("a possible duplicate is shown masked and must be reviewed before anything is created", async ({
    page,
  }) => {
    await signInAs(page, physicianPortal, reception);
    await page.goto(`${physicianPortal.url}/patients/new`);
    const person = {
      firstName: "Maia",
      lastName: "Okafor",
      dateOfBirth: "1988-03-14",
      gender: "female",
      mobile: "+12025550101",
    };
    const form = await fillRegistrationForm(page, person);
    await form.getByRole("button", { name: "Register patient" }).click();

    const dialog = page.getByRole("dialog", { name: "Possible existing patients" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Likely same person")).toBeVisible();
    await expect(dialog.getByText(/M\*\*\* O\*\*\*\*\*/)).toBeVisible();
    await expect(dialog.getByText("Maya")).toHaveCount(0); // masked, not revealed
    await expect(dialog.getByRole("link", { name: "Open record" })).toBeVisible(); // already registered here

    const confirm = dialog.getByRole("button", { name: "This is a different person" });
    await expect(confirm).toBeDisabled();
    await dialog
      .getByLabel(/Why is this a different person/)
      .fill("Cousin of the existing patient, ID card checked");
    await expect(confirm).toBeEnabled();
    await dialog.getByRole("button", { name: "Go back" }).click();
    await expect(dialog).toBeHidden();
  });

  test("another organization links an existing patient after verification and keeps the same Patient ID", async ({
    page,
    request,
  }) => {
    const existing = await registerViaApi(request); // registered at Riverside, unknown to Northgate
    await signInAs(page, physicianPortal, `northgate.admin@${domain}`);
    await page.goto(`${physicianPortal.url}/patients/new`);

    await page.getByLabel("Patient ID").first().fill(existing.patientCode);
    await page.getByRole("button", { name: "Find patient" }).click();
    const result = page.getByRole("list", { name: "Possible matches" });
    await expect(result.getByText(existing.patientCode)).toBeVisible();
    await expect(result.getByText(existing.firstName)).toHaveCount(0); // masked until identity is verified
    await result.getByRole("button", { name: "Verify and link" }).click();

    const dialog = page.getByRole("dialog", { name: "Verify and link patient" });
    await dialog.getByLabel("Verification method").selectOption("document");
    await expect(dialog.getByRole("button", { name: "Link patient" })).toBeDisabled();
    await dialog.getByLabel(/I checked the original document/).check();
    await dialog.getByRole("button", { name: "Link patient" }).click();

    await expect(page.getByRole("heading", { level: 1, name: existing.fullName })).toBeVisible();
    await expect(page.getByText(existing.patientCode).first()).toBeVisible();
    await expect(page.getByText(/^NORTHGATE-CLINIC-\d{6}$/).first()).toBeVisible(); // this clinic's own MRN
    await expect(page.getByText(/^RIVERSIDE-CLINIC/)).toHaveCount(0); // other clinics stay private
    await page.getByRole("tab", { name: "Medical history" }).click();
    await expect(page.getByText("Restricted")).toBeVisible();
  });
  test("a physician can open an unrelated record only through audited emergency access", async ({
    page,
    request,
  }) => {
    const lucia = await findDemoPatient(request, "Lucía Fernández", asReception);
    await signInAs(page, physicianPortal, `physician@${domain}`);
    await page.getByRole("link", { name: "Patients" }).first().click();
    await page.getByRole("button", { name: "Emergency access" }).click();

    const dialog = page.getByRole("dialog", { name: /Emergency/ });
    await dialog.getByLabel("Patient ID").fill(lucia.patientCode);
    const open = dialog.getByRole("button", { name: "Open record" });
    await expect(open).toBeDisabled();
    await dialog
      .getByLabel("Why is emergency access needed?")
      .fill("Patient collapsed in the waiting room, need allergy information");
    // Needed only when this person already used emergency access for the patient in the last 24 hours
    // (re-runs against the same database); harmless otherwise.
    await dialog.getByLabel("Your password (only for more time)").fill(demoPassword());
    await open.click();

    await expect(page.getByText("Emergency access is active")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Lucía Fernández" })).toBeVisible();
    await page.getByRole("tab", { name: "Medical history" }).click();
    await expect(page.getByText("Restricted")).toHaveCount(0); // clinical profile is readable during the emergency window
    await expect(page.getByRole("button", { name: "Edit medical history" })).toHaveCount(0); // but read-only
  });
});

test.describe.serial("the patient's own record", () => {
  test("Maya sees her record, family, shares and withdraws consent, uploads a document, and reads who accessed her record", async ({
    page,
  }) => {
    await signInAs(page, patientPortal, `patient@${domain}`);
    await page.getByRole("link", { name: "Medical records" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Maya Okafor" })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(11);

    const child = newPerson().firstName; // unique per run so the test can be repeated against the same database
    // Family: the seeded child has her own record.
    await page.getByRole("tab", { name: "Family members" }).click();
    await expect(page.getByRole("cell", { name: "Zara Okafor" })).toBeVisible();
    await page.getByRole("button", { name: "Add family member" }).click();
    const family = page.getByRole("dialog", { name: "Add family member" });
    await family.getByLabel("First name").fill(child);
    await family.getByLabel("Last name").fill("Okafor");
    await family.getByLabel("Date of birth").fill("2021-06-01");
    await family.getByLabel("Gender", { exact: true }).selectOption("male");
    await family.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("cell", { name: `${child} Okafor` })).toBeVisible();
    await page.getByRole("link", { name: `${child} Okafor` }).click();
    await expect(page.getByRole("heading", { level: 1, name: `${child} Okafor` })).toBeVisible();
    await expect(page.getByText("Managing for family")).toBeVisible();
    await page.goBack();

    // Consent: share documents with Northgate, then withdraw.
    await page.getByRole("tab", { name: "Consent and access history" }).click();
    await page.getByRole("button", { name: "Share my records" }).click();
    const grant = page.getByRole("dialog", { name: "Share my records" });
    await grant
      .getByLabel("Share with")
      .selectOption({ label: "Northgate Medical Centre (Clinic)" });
    await grant.getByRole("button", { name: "Share my records" }).click();
    const consents = page.getByRole("table", { name: "Data sharing and consent" });
    // Earlier runs against this database leave older rows, so look at the active one.
    const active = consents.getByRole("row", { name: /Northgate Medical Centre.*Active/ });
    await expect(active).toHaveCount(1);
    await active.getByRole("button", { name: "Stop sharing" }).click();
    await expect(
      consents.getByRole("row", { name: /Northgate Medical Centre.*Active/ }),
    ).toHaveCount(0);
    await expect(
      consents.getByRole("row", { name: /Northgate Medical Centre.*Withdrawn/ }).first(),
    ).toBeVisible();

    // Access history lists real access events, including the emergency access from the staff test.
    await expect(page.getByRole("table", { name: "Record access history" })).toBeVisible();
    await expect(
      page.getByRole("cell", { name: /Viewed record|Registered|Looked up/ }).first(),
    ).toBeVisible();

    // Documents: upload and download.
    await page.getByRole("tab", { name: "Documents" }).click();
    await page.getByRole("button", { name: "Upload document" }).first().click();
    const upload = page.getByRole("dialog", { name: "Upload document" });
    await upload.getByLabel("File").setInputFiles({
      name: "labs.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
    await expect(upload.getByLabel("Title")).toHaveValue("labs"); // defaults to the file name
    const title = `Lab printout ${Date.now()}`;
    await upload.getByLabel("Title").fill(title);
    await upload.getByRole("button", { name: "Upload document" }).click();
    const docs = page.getByRole("table", { name: "Documents" });
    const row = docs.getByRole("row", { name: new RegExp(title) });
    await expect(row).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      row.getByRole("button", { name: "Download" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("labs.pdf");
  });

  test("a patient cannot change legal identity fields", async ({ page }) => {
    await signInAs(page, patientPortal, `patient@${domain}`);
    await page.goto(`${patientPortal.url}/records`);
    await page.getByRole("tab", { name: "Personal information" }).click();
    await page.getByRole("button", { name: "Edit details" }).click();
    const drawer = page.getByRole("dialog", { name: "Edit details" });
    await expect(drawer.getByLabel("First name")).toBeDisabled();
    await expect(drawer.getByLabel("Date of birth")).toBeDisabled();
    await expect(drawer.getByLabel("Email address")).toBeEnabled();
  });

  test("a new patient registers with a one-time code and lands in their own account", async ({
    page,
  }) => {
    const person = newPerson();
    await page.goto(`${patientPortal.url}/login`);
    await page.getByRole("link", { name: "Create a patient account" }).click();
    await expect(page.getByRole("heading", { name: "Register as a patient" })).toBeVisible();

    await page.getByLabel("Mobile number").fill(person.mobile);
    await page.getByRole("button", { name: "Send code" }).click();
    await expect(page.getByLabel("6-digit code")).toBeVisible();
    await expect(page.getByLabel("Mobile number")).toBeDisabled();

    await page.getByLabel("6-digit code").fill(otpFor(person.mobile));
    await page.getByLabel("First name").fill(person.firstName);
    await page.getByLabel("Last name").fill(person.lastName);
    await page.getByLabel("Date of birth").fill(person.dateOfBirth);
    await page.getByLabel("Gender", { exact: true }).selectOption(person.gender);
    await page.getByLabel("Address line 1").fill("5 New Street");
    await page.getByLabel("City").fill("Springfield");
    await page.getByLabel("District").fill("Sangamon");
    await page.getByLabel("State").fill("Illinois");
    await page.getByLabel("Country (2-letter code)").fill("US");
    await page.getByLabel("PIN / postal code").fill("62701");
    await page.getByLabel("Email address").fill(`self.${Date.now()}@example.org`);
    await page.getByLabel("Password").fill("a-long-enough-password");
    await page.getByLabel(/privacy notice/).check();
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: new RegExp(`Welcome back, ${person.firstName}`),
      }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Medical records" }).first().click();
    await expect(
      page.getByRole("heading", { level: 1, name: `${person.firstName} ${person.lastName}` }),
    ).toBeVisible();
    await expect(page.getByText(/^PAT-\d{4}-\d{6}$/).first()).toBeVisible();
    await expect(page.getByText("Verified").first()).toBeVisible(); // the OTP verified the number
  });
});

test.describe.serial("platform administration", () => {
  test("the super admin sees minimal patient data, closes and reopens an account, and merges duplicates with a second approver", async ({
    page,
    request,
    browser,
  }) => {
    const a = await registerViaApi(request);
    const b = await registerViaApi(request);
    await signInAs(page, adminPortal, `admin@${domain}`);
    await page.getByRole("link", { name: "Patients" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Patient accounts" })).toBeVisible();

    const table = page.getByRole("table", { name: "Patient accounts" });
    await page.getByLabel("Search").fill(a.patientCode);
    const row = table.getByRole("row", { name: new RegExp(a.patientCode) });
    await expect(row).toBeVisible();
    await expect(page.getByText(a.mobile)).toHaveCount(0); // no contact details for administrators
    await row.getByRole("button", { name: "Deactivate" }).click();
    const status = page.getByRole("dialog", { name: "Deactivate" });
    await status.getByLabel(/Reason/).fill("Patient asked to close the account");
    await status.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("Account status updated.")).toBeVisible();
    await expect(row.getByText("Inactive")).toBeVisible();
    await row.getByRole("button", { name: "Reactivate" }).click();
    await page
      .getByRole("dialog", { name: "Reactivate" })
      .getByLabel(/Reason/)
      .fill("Patient confirmed identity again");
    await page
      .getByRole("dialog", { name: "Reactivate" })
      .getByRole("button", { name: "Confirm" })
      .click();
    await expect(row.getByText("Active")).toBeVisible();

    // Merge two records.
    await page.getByLabel("Search").fill("");
    await page.getByLabel("Search").fill(a.lastName.slice(0, 3));
    await page.getByLabel("Search").fill("");
    for (const code of [a.patientCode, b.patientCode]) {
      await page.getByLabel("Search").fill(code);
      await table.getByRole("checkbox", { name: code }).check();
    }
    await page.getByRole("button", { name: "Request merge" }).first().click();
    const merge = page.getByRole("dialog", { name: "Request a merge of duplicate records" });
    await expect(merge.getByText(/second administrator approves/)).toBeVisible();
    await merge.getByLabel("Record to keep").selectOption({ index: 1 });
    await merge
      .getByLabel(/Reason/)
      .fill("Same person registered twice, confirmed at the front desk");
    await merge.getByRole("button", { name: "Request merge" }).click();
    await expect(page.getByText(/Merge request submitted/)).toBeVisible();

    // The requester cannot approve their own request.
    const requests = page.getByRole("table", { name: "Merge requests" });
    const mine = requests.getByRole("row", {
      name: new RegExp(`${a.patientCode}|${b.patientCode}`),
    });
    await expect(mine.first().getByText(/Another administrator must decide/)).toBeVisible();
    await expect(mine.first().getByRole("button", { name: "Approve" })).toHaveCount(0);

    // A second administrator approves.
    const second = await browser.newContext();
    const page2 = await second.newPage();
    await signInAs(page2, adminPortal, `admin2@${domain}`);
    await page2.getByRole("link", { name: "Patients" }).first().click();
    const theirs = page2
      .getByRole("table", { name: "Merge requests" })
      .getByRole("row", { name: new RegExp(`${a.patientCode}|${b.patientCode}`) });
    await theirs.first().getByRole("button", { name: "Approve" }).click();
    await expect(page2.getByText("Request approved and applied.")).toBeVisible();
    await expect(
      page2
        .getByRole("table", { name: "Merge history" })
        .getByRole("button", { name: "Request reversal" })
        .first(),
    ).toBeVisible();
    await second.close();
  });

  test("emergency-access alerts are visible to the administrator", async ({ page }) => {
    await signInAs(page, adminPortal, `admin@${domain}`);
    await page.goto(`${adminPortal.url}/patients`);
    const logs = page.getByRole("table", { name: "Patient record access" });
    await expect(logs.getByText("Alert").first()).toBeVisible();
    await expect(logs.getByText("Emergency access").first()).toBeVisible();
  });

  test("administrators cannot reach a patient's clinical record through the clinic portal", async ({
    request,
  }) => {
    const maya = await findDemoPatient(request, "Maya Okafor", asReception);
    const login = await request.post(`http://localhost:4000/api/v1/auth/login`, {
      data: { email: `admin@${domain}`, password: adminPassword(), portal: "super_admin" },
    });
    const { accessToken } = (await login.json()) as { accessToken: string };
    for (const path of ["", "/clinical-profile", "/documents"]) {
      const res = await request.get(`http://localhost:4000/api/v1/patients/${maya.id}${path}`, {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect([403, 404]).toContain(res.status());
    }
  });
});

const VIEWPORTS = [
  { name: "mobile", width: 375, height: 812 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

test.describe("responsive patient screens", () => {
  test("list, registration and record fit every screen size", async ({ page, request }) => {
    const created = await registerViaApi(request);
    await page.setViewportSize({ width: 1280, height: 800 });
    await signInAs(page, physicianPortal, reception);
    await expect(page.getByRole("heading", { level: 1, name: /Welcome back/ })).toBeVisible();

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);

      await page.goto(`${physicianPortal.url}/patients`);
      await expect(page.getByRole("table", { name: "Patients" })).toBeVisible();
      await expectNoHorizontalScroll(page);
      await page.screenshot({
        path: `e2e/screenshots/patients-list-${viewport.name}.png`,
        fullPage: true,
      });
      if (viewport.name === "mobile") {
        // Rows stack into labelled blocks instead of scrolling sideways.
        await expect(page.locator(".cb-table tbody td").first()).toHaveCSS("display", "flex");
      }

      await page.goto(`${physicianPortal.url}/patients/new`);
      await expect(page.getByRole("heading", { name: "New patient" })).toBeVisible();
      await expectNoHorizontalScroll(page);
      await page.screenshot({
        path: `e2e/screenshots/patients-register-${viewport.name}.png`,
        fullPage: true,
      });

      await page.goto(`${physicianPortal.url}/patients/${created.id}`);
      await expect(page.getByRole("heading", { level: 1, name: created.fullName })).toBeVisible();
      await expectNoHorizontalScroll(page);
      await page.screenshot({
        path: `e2e/screenshots/patient-record-${viewport.name}.png`,
        fullPage: true,
      });

      if (viewport.name === "mobile") {
        // The 11 tabs scroll inside their own strip; the page itself does not.
        const strip = page.locator(".cb-tabs__list");
        expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
        await page.getByRole("tab", { name: "Personal information" }).click();
        await page.getByRole("button", { name: "Edit details" }).click();
        const drawer = page.getByRole("dialog", { name: "Edit details" });
        const box = await drawer.boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(370); // a full-screen sheet on phones
        await expectNoHorizontalScroll(page);
        await page.screenshot({ path: "e2e/screenshots/patient-edit-drawer-mobile.png" });
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
      }
    }
  });

  test("the patient record works right-to-left in Arabic on a phone", async ({ page, request }) => {
    const created = await registerViaApi(request);
    await page.setViewportSize({ width: 375, height: 812 });
    await signInAs(page, physicianPortal, reception);
    await expect(page.getByRole("heading", { level: 1, name: /Welcome back/ })).toBeVisible();
    await page.getByLabel("Language").selectOption("ar");
    await page.goto(`${physicianPortal.url}/patients/${created.id}`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1, name: created.fullName })).toBeVisible();
    await expect(page.getByRole("tab", { name: "المعلومات الشخصية" })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.screenshot({
      path: "e2e/screenshots/patient-record-rtl-mobile.png",
      fullPage: true,
    });

    await page.getByRole("tab", { name: "المعلومات الشخصية" }).click();
    await page.getByRole("button", { name: "تعديل البيانات" }).click();
    const drawer = page.getByRole("dialog", { name: "تعديل البيانات" });
    const box = await drawer.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(370);
    await page.screenshot({ path: "e2e/screenshots/patient-edit-drawer-rtl-mobile.png" });
  });
});

test.describe("patient list at laptop width", () => {
  test("Status and Actions stay reachable at 1280px", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signInAs(page, physicianPortal, reception);
    await page.goto(`${physicianPortal.url}/patients`);
    const table = page.getByRole("table", { name: /Patients/ });
    const firstRow = table.getByRole("row").nth(1);
    await expect(firstRow).toBeVisible();
    await expect(firstRow.getByRole("link", { name: "View" })).toBeInViewport();
    await expect(table.getByRole("columnheader", { name: "Actions" })).toBeInViewport();
    await expectNoHorizontalScroll(page);
  });
});
