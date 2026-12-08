import type { PatientDetail, Portal, Session } from "@carebridge/contracts";
import type { LightMyRequestResponse } from "fastify";
import { bearer, type TestContext } from "./helpers";

let counter = 100;

/** A unique fictional person. Names, date of birth and phone number all differ so they never look like duplicates. */
export function person(overrides: Record<string, unknown> = {}) {
  const n = ++counter;
  const letters = "bcdfghjklmnprstvwz";
  const vowels = "aeiou";
  const word = (seed: number) =>
    Array.from(
      { length: 6 },
      (_, i) =>
        (i % 2 === 0 ? letters : vowels)[
          (seed * (i + 3) + i * 7) % (i % 2 === 0 ? letters.length : vowels.length)
        ],
    ).join("");
  return {
    firstName: word(n).replace(/^./, (c) => c.toUpperCase()),
    lastName: word(n * 7 + 1).replace(/^./, (c) => c.toUpperCase()) + "son",
    dateOfBirth: `${1940 + (n % 60)}-${String((n % 12) + 1).padStart(2, "0")}-${String((n % 27) + 1).padStart(2, "0")}`,
    gender: n % 2 ? "female" : "male",
    mobile: `+12025552${String(n).padStart(3, "0")}`,
    preferredLanguage: "en",
    address: {
      line1: "1 Test Road",
      city: "Springfield",
      district: "Sangamon",
      state: "Illinois",
      country: "US",
      postalCode: "62701",
    },
    emergencyContact: { name: "Test Contact", phone: "+12025559999", relationship: "Friend" },
    privacyNoticeAcknowledged: true,
    ...overrides,
  };
}

export function api(ctx: TestContext) {
  const call = (
    session: Session | null,
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    url: string,
    payload?: unknown,
  ) =>
    ctx.app.inject({
      method,
      url: `/api/v1${url}`,
      ...(session ? { headers: bearer(session) } : {}),
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });

  /** Signs in and, if needed, switches to the named organization. */
  const loginAt = async (
    name: string,
    portal: Portal,
    organizationName?: string,
  ): Promise<Session> => {
    const { session } = await ctx.login(name, portal);
    const active = session.memberships.find(
      (m) => m.organizationId === session.activeOrganizationId,
    );
    if (!organizationName || active?.organizationName === organizationName) return session;
    const target = session.memberships.find((m) => m.organizationName === organizationName);
    if (!target) throw new Error(`${name} has no membership in ${organizationName}`);
    const res = await call(session, "POST", "/auth/switch-organization", {
      organizationId: target.organizationId,
    });
    return res.json<Session>();
  };

  const ok = <T>(res: LightMyRequestResponse, status = 200): T => {
    if (res.statusCode !== status)
      throw new Error(`expected ${status} but got ${res.statusCode}: ${res.body}`);
    return res.json<T>();
  };

  /** Finds a seeded demo patient by name through the receptionist's list. */
  const findPatient = async (session: Session, name: string) => {
    const res = await call(session, "GET", `/patients?q=${encodeURIComponent(name)}`);
    const found = ok<{ items: { id: string; fullName: string; patientCode: string }[] }>(
      res,
    ).items.find((p) => p.fullName === name);
    if (!found) throw new Error(`demo patient ${name} not visible to this user`);
    return found;
  };

  const register = (session: Session, overrides: Record<string, unknown> = {}) =>
    call(session, "POST", "/patients", person(overrides)).then((res) => ok<PatientDetail>(res));

  return { call, loginAt, ok, findPatient, register };
}

export function multipart(
  fields: Record<string, string>,
  file: { name: string; type: string; data: Buffer },
) {
  const boundary = `----cbtest${Math.random().toString(16).slice(2)}`;
  const parts: Buffer[] = Object.entries(fields).map(([key, value]) =>
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
    ),
  );
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
    ),
    file.data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return {
    payload: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

export const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

let accountCounter = 0;

/** Creates a brand-new patient account through the real OTP self-registration flow. */
export async function registerSelf(ctx: TestContext, overrides: Record<string, unknown> = {}) {
  const t = api(ctx);
  const data = person({
    email: `self.${Date.now()}.${++accountCounter}@example.org`,
    ...overrides,
  });
  const { challengeId } = t.ok<{ challengeId: string }>(
    await t.call(null, "POST", "/patient-registration/otp", { mobile: data.mobile }),
  );
  const code = ctx.sms.lastCodeFor(data.mobile as string);
  const res = await t.call(null, "POST", "/patient-registration", {
    ...data,
    password: "a-long-enough-password",
    challengeId,
    code,
    noticeVersion: "2026-01",
  });
  const session = t.ok<Session>(res);
  const patient = t.ok<PatientDetail>(await t.call(session, "GET", "/patients/mine"));
  return { session, patient, data, email: (data as { email?: string }).email as string };
}
