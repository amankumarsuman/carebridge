import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface PortalFixture {
  key: "patient" | "physician" | "laboratory" | "pharmacy" | "super_admin";
  url: string;
  email: string;
  /** Navigation entries the account's role should see. */
  nav: string[];
}

export const domain = "demo.carebridge.test";

export const PORTALS: PortalFixture[] = [
  {
    key: "patient",
    url: "http://localhost:5173",
    email: `patient@${domain}`,
    nav: ["Dashboard", "Appointments", "Medical records", "Lab results", "Prescriptions"],
  },
  {
    key: "physician",
    url: "http://localhost:5174",
    email: `physician@${domain}`,
    nav: ["Dashboard", "Patients", "Appointments", "Lab orders", "Prescriptions"],
  },
  {
    key: "laboratory",
    url: "http://localhost:5175",
    email: `lab@${domain}`,
    nav: ["Dashboard", "Test orders", "Samples", "Results"],
  },
  {
    key: "pharmacy",
    url: "http://localhost:5176",
    email: `pharmacy@${domain}`,
    nav: ["Dashboard", "Prescriptions", "Dispensing", "Inventory"],
  },
  {
    key: "super_admin",
    url: "http://localhost:5177",
    email: `admin@${domain}`,
    nav: ["Dashboard", "Organizations", "Users", "Audit log"],
  },
];

export function demoPassword(): string {
  const password = process.env["DEMO_SEED_PASSWORD"];
  if (!password) throw new Error("DEMO_SEED_PASSWORD is not set. Run `npm run setup` first.");
  return password;
}

/** The demo super admins have their own password, separate from the shared demo one. */
export function adminPassword(): string {
  const password = process.env["DEMO_ADMIN_PASSWORD"];
  if (!password) throw new Error("DEMO_ADMIN_PASSWORD is not set. Run `npm run setup` first.");
  return password;
}
export async function signIn(
  page: Page,
  portal: PortalFixture,
  email = portal.email,
  password = portal.key === "super_admin" ? adminPassword() : demoPassword(),
) {
  await page.goto(`${portal.url}/login`);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "page should not scroll horizontally").toBeLessThanOrEqual(0);
}

export const API = "http://localhost:4000/api/v1";

/** Reads the newest one-time code the development SMS gateway "sent" to a number. */
export function otpFor(mobile: string): string {
  const file = resolve(import.meta.dirname, "../apps/api/.data/sms-outbox.jsonl");
  if (!existsSync(file)) throw new Error("No SMS outbox yet");
  const lines = readFileSync(file, "utf8").trim().split("\n").reverse();
  for (const line of lines) {
    const entry = JSON.parse(line) as { to: string; message: string };
    const code = entry.to === mobile ? /\b(\d{6})\b/.exec(entry.message)?.[1] : undefined;
    if (code) return code;
  }
  throw new Error(`No code sent to ${mobile}`);
}

const letters = "abcdefghijklmnopqrstuvwxyz";
const randomWord = (length: number) =>
  Array.from({ length }, () => letters[Math.floor(Math.random() * letters.length)]).join("");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const between = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;

/**
 * A unique fictional person. Random names and birth dates keep the duplicate detector from
 * (rightly) treating test patients as the same person, however many runs the database has seen.
 */
export function newPerson() {
  return {
    firstName: cap(randomWord(8)),
    lastName: cap(randomWord(9)),
    dateOfBirth: `${between(1930, 2015)}-${String(between(1, 12)).padStart(2, "0")}-${String(between(1, 28)).padStart(2, "0")}`,
    gender: "female",
    mobile: `+1202556${String(between(0, 9999)).padStart(4, "0")}`,
  };
}
/** Signs in through the API and registers a patient (to arrange test data without clicking through forms). */
export async function registerViaApi(request: APIRequestContext, as = `reception@${domain}`) {
  const login = await request.post(`${API}/auth/login`, {
    data: { email: as, password: demoPassword(), portal: "physician" },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const person = newPerson();
  const res = await request.post(`${API}/patients`, {
    headers: { authorization: `Bearer ${accessToken}` },
    data: {
      ...person,
      preferredLanguage: "en",
      address: {
        line1: "1 Test Road",
        city: "Springfield",
        district: "Sangamon",
        state: "Illinois",
        country: "US",
        postalCode: "62701",
      },
      privacyNoticeAcknowledged: true,
    },
  });
  expect(res.ok(), await res.text()).toBe(true);
  const detail = (await res.json()) as {
    id: string;
    patientCode: string;
    fullName: string;
    organizations: { mrn: string }[];
  };
  return { ...person, ...detail };
}

export async function findDemoPatient(
  request: APIRequestContext,
  name: string,
  as: { email: string; portal: string },
) {
  const login = await request.post(`${API}/auth/login`, {
    data: { email: as.email, password: demoPassword(), portal: as.portal },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const res = await request.get(`${API}/patients?q=${encodeURIComponent(name)}&pageSize=100`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const items = (
    (await res.json()) as { items: { id: string; fullName: string; patientCode: string }[] }
  ).items;
  const found = items.find((p) => p.fullName === name);
  if (!found) throw new Error(`demo patient ${name} not found`);
  return found;
}
