import type { PatientDetail, Session } from "@carebridge/contracts";
import { PortalApp, type PortalConfig } from "@carebridge/portal-kit";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PatientDetailRoute,
  PatientListPage,
  RegistrationPage,
  SelfRegistrationPage,
} from "./index";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const PATIENT = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";

const session = (role: "physician" | "receptionist" | "patient" = "receptionist"): Session => ({
  accessToken: "token",
  expiresInSeconds: 900,
  user: { id: USER, email: "staff@demo.carebridge.test", fullName: "Nadia Petrov", locale: "en" },
  memberships: [
    {
      organizationId: ORG,
      organizationName: "Riverside Family Clinic",
      organizationType: "clinic",
      role,
    },
  ],
  activeOrganizationId: ORG,
});

const detail = (overrides: Partial<PatientDetail> = {}): PatientDetail => ({
  id: PATIENT,
  patientCode: "PAT-2026-000001",
  status: "active",
  firstName: "Maya",
  middleName: null,
  lastName: "Okafor",
  fullName: "Maya Okafor",
  dateOfBirth: "1988-03-14",
  age: 38,
  gender: "female",
  bloodGroup: "O+",
  preferredLanguage: "en",
  mobile: "+12025550101",
  mobileVerified: true,
  alternateMobile: null,
  email: null,
  address: {
    line1: "12 Demo Street",
    city: "Springfield",
    district: "Sangamon",
    state: "Illinois",
    country: "US",
    postalCode: "62701",
  },
  emergencyContact: null,
  identifiers: [],
  organizations: [
    {
      organizationId: ORG,
      organizationName: "Riverside Family Clinic",
      organizationType: "clinic",
      mrn: "RIVERSIDE-CLINIC-000001",
      status: "active",
      registeredAt: "2026-01-05T09:00:00.000Z",
      lastVisitAt: null,
    },
  ],
  hasAccount: false,
  createdAt: "2026-01-05T09:00:00.000Z",
  updatedAt: "2026-01-05T09:00:00.000Z",
  access: {
    basis: "org_association",
    level: "demographics",
    canEdit: true,
    editableFields: ["firstName", "address"],
    canViewClinical: false,
    canWriteClinical: false,
    canManageConsents: false,
    canManageFamily: false,
    expiresAt: null,
  },
  ...overrides,
});

const listItem = (i: number) => ({
  id: i === 1 ? PATIENT : OTHER,
  patientCode: `PAT-2026-00000${i}`,
  fullName: i === 1 ? "Maya Okafor" : "Jonas Weber",
  age: 38 + i,
  gender: i === 1 ? "female" : "male",
  mobile: "+12025550101",
  mobileVerified: i === 1,
  organizationId: ORG,
  organizationName: "Riverside Family Clinic",
  mrn: `RIVERSIDE-CLINIC-00000${i}`,
  registeredAt: "2026-01-05T09:00:00.000Z",
  lastVisitAt: null,
  status: "active",
});

type Handler = (call: { url: URL; body: unknown }) => unknown;
let calls: { method: string; path: string; search: URLSearchParams; body: unknown }[];

function mockApi(handlers: Record<string, Handler>, who: Session = session()) {
  const respond = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname, search: url.searchParams, body });
    if (url.pathname === "/api/v1/auth/refresh") return respond(200, who);
    const handler = handlers[`${method} ${url.pathname}`];
    if (!handler)
      return respond(404, { error: { code: "not_found", message: "x", requestId: "r" } });
    const result = handler({ url, body });
    return Array.isArray(result) ? respond(result[0] as number, result[1]) : respond(200, result);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderAt(path: string, config: Partial<PortalConfig> = {}) {
  const full: PortalConfig = {
    portal: "physician",
    navigation: [{ id: "patients", path: "/patients", labelKey: "nav.patients", icon: "users" }],
    pages: { patients: <PatientListPage /> },
    routes: [
      { path: "/patients/new", element: <RegistrationPage /> },
      { path: "/patients/:patientId", element: <PatientDetailRoute /> },
    ],
    ...config,
  };
  return render(
    <PortalApp
      config={full}
      apiBaseUrl="http://api.test"
      router={(children) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>}
    />,
  );
}

beforeEach(() => {
  calls = [];
  window.localStorage.setItem("carebridge.locale", "en");
});

describe("patient list", () => {
  it("shows list-safe columns, sorts, filters and paginates through the API", async () => {
    mockApi({
      "GET /api/v1/patients": ({ url }) => ({
        items: [listItem(1), listItem(2)],
        page: Number(url.searchParams.get("page")),
        pageSize: Number(url.searchParams.get("pageSize")),
        total: 60,
      }),
    });
    renderAt("/patients");
    const user = userEvent.setup({ delay: null });

    const table = await screen.findByRole("table", { name: "Patients" });
    expect(within(table).getByRole("link", { name: "PAT-2026-000001" })).toHaveAttribute(
      "href",
      `/patients/${PATIENT}`,
    );
    expect(within(table).getByText("RIVERSIDE-CLINIC-000001")).toBeInTheDocument();
    expect(within(table).getAllByText("Verified")).toHaveLength(1);
    expect(screen.getByText("Showing 1–25 of 60")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(calls.at(-1)?.search.get("page")).toBe("2"));
    expect(await screen.findByText("Showing 26–50 of 60")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Patient name" }));
    await waitFor(() => expect(calls.at(-1)?.search.get("sort")).toBe("name"));
    expect(calls.at(-1)?.search.get("direction")).toBe("asc");
    expect(calls.at(-1)?.search.get("page")).toBe("1"); // changing sort returns to page 1

    await user.selectOptions(screen.getByLabelText("Gender"), "female");
    await waitFor(() => expect(calls.at(-1)?.search.get("gender")).toBe("female"));

    await user.type(screen.getByLabelText("Search"), "okafor");
    await waitFor(() => expect(calls.at(-1)?.search.get("q")).toBe("okafor"));
  });

  it("offers registration and emergency access only to roles that hold those permissions", async () => {
    mockApi(
      { "GET /api/v1/patients": () => ({ items: [], page: 1, pageSize: 25, total: 0 }) },
      session("receptionist"),
    );
    const first = renderAt("/patients");
    expect(await screen.findByText("No patients found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Register patient" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Emergency access" })).not.toBeInTheDocument();
    first.unmount();

    mockApi(
      { "GET /api/v1/patients": () => ({ items: [], page: 1, pageSize: 25, total: 0 }) },
      session("physician"),
    );
    renderAt("/patients");
    expect(await screen.findByRole("button", { name: "Emergency access" })).toBeInTheDocument();
  });

  it("shows a localized error instead of server text when loading fails", async () => {
    mockApi({
      "GET /api/v1/patients": () => [
        500,
        { error: { code: "internal_error", message: "SQL exploded at line 9", requestId: "r" } },
      ],
    });
    renderAt("/patients");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Please try again.",
    );
    expect(screen.queryByText(/SQL/)).not.toBeInTheDocument();
  });
});

describe("registration", () => {
  const fillRequired = async (user: ReturnType<typeof userEvent.setup>) => {
    // The lookup panel above the form reuses some labels, so scope to the "New patient" card.
    const form = within(
      screen.getByRole("heading", { name: "New patient" }).closest("section") as HTMLElement,
    );
    await user.type(form.getByLabelText(/First name/), "Maia");
    await user.type(form.getByLabelText(/Last name/), "Okafor");
    await user.type(form.getByLabelText(/Date of birth/), "1988-03-14");
    await user.selectOptions(form.getByLabelText(/^Gender/), "female");
    await user.type(form.getByLabelText(/^Mobile number/), "+12025550101");
    await user.type(form.getByLabelText(/Address line 1/), "1 Road");
    await user.type(form.getByLabelText(/^City/), "Springfield");
    await user.type(form.getByLabelText(/District/), "Sangamon");
    await user.type(form.getByLabelText(/^State/), "Illinois");
    await user.type(form.getByLabelText(/Country/), "US");
    await user.type(form.getByLabelText(/PIN/), "62701");
    await user.click(form.getByLabelText(/privacy notice/));
  };
  it("never creates a record before a possible duplicate is reviewed, and records why a different person was confirmed", async () => {
    const match = {
      patientId: PATIENT,
      patientCode: "PAT-2026-000001",
      maskedName: "M*** O*****",
      birthYear: 1988,
      maskedMobile: "+12*******01",
      confidence: "high",
      reasons: ["mobile", "date_of_birth", "name"],
      alreadyAssociated: false,
    };
    mockApi({
      "GET /api/v1/organizations/11111111-1111-4111-8111-111111111111/providers": () => ({
        items: [],
      }),
      "POST /api/v1/patients/duplicate-check": () => ({ matches: [match] }),
      "POST /api/v1/patients": () => detail({ id: OTHER }),
      [`GET /api/v1/patients/${OTHER}`]: () => detail({ id: OTHER }),
    });
    renderAt("/patients/new");
    const user = userEvent.setup({ delay: null });
    await screen.findByRole("heading", { name: "Register patient" });
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "Register patient" }));

    const dialog = await screen.findByRole("dialog", { name: "Possible existing patients" });
    expect(within(dialog).getByText("M*** O*****", { exact: false })).toBeInTheDocument();
    expect(within(dialog).getByText("Likely same person")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/v1/patients")).toBe(false); // nothing created yet

    const confirm = within(dialog).getByRole("button", { name: "This is a different person" });
    expect(confirm).toBeDisabled();
    await user.type(
      within(dialog).getByLabelText(/Why is this a different person/),
      "Cousin, ID card checked",
    );
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/api/v1/patients")).toBe(true),
    );
    const created = calls.find((c) => c.method === "POST" && c.path === "/api/v1/patients");
    expect(created?.body).toMatchObject({
      duplicateReview: { confirmedDistinct: true, reason: "Cousin, ID card checked" },
      mobile: "+12025550101",
      privacyNoticeAcknowledged: true,
    });
  });

  it("flags the fields that are wrong without sending anything", async () => {
    mockApi({
      "GET /api/v1/organizations/11111111-1111-4111-8111-111111111111/providers": () => ({
        items: [],
      }),
    });
    renderAt("/patients/new");
    const user = userEvent.setup({ delay: null });
    await screen.findByRole("heading", { name: "Register patient" });
    await user.click(screen.getByRole("button", { name: "Register patient" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Please check the highlighted fields.",
    );
    expect(calls.some((c) => c.method === "POST" && !c.path.includes("/auth/"))).toBe(false);
  });

  it("explains that Aadhaar is never collected", async () => {
    mockApi({
      "GET /api/v1/organizations/11111111-1111-4111-8111-111111111111/providers": () => ({
        items: [],
      }),
    });
    renderAt("/patients/new");
    expect(
      await screen.findByText("Aadhaar is never collected or used as an identifier."),
    ).toBeInTheDocument();
  });
});

describe("patient record", () => {
  it("shows eleven tabs, supports keyboard navigation, and keeps clinical sections restricted for registration staff", async () => {
    mockApi({
      [`GET /api/v1/patients/${PATIENT}`]: () => detail(),
      [`GET /api/v1/patients/${PATIENT}/care-relationships`]: () => ({ items: [] }),
    });
    renderAt(`/patients/${PATIENT}`);
    const user = userEvent.setup({ delay: null });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Maya Okafor" }),
    ).toBeInTheDocument();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "Overview",
      "Personal information",
      "Medical history",
      "Appointments",
      "Consultations",
      "Diagnoses",
      "Prescriptions",
      "Laboratory reports",
      "Documents",
      "Family members",
      "Consent and access history",
    ]);
    expect(screen.getAllByText("RIVERSIDE-CLINIC-000001").length).toBeGreaterThan(0);

    tabs[0]?.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Personal information" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.click(screen.getByRole("tab", { name: "Medical history" }));
    expect(await screen.findByText("Restricted")).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith("/clinical-profile"))).toBe(false); // never even asked

    await user.click(screen.getByRole("tab", { name: "Diagnoses" }));
    expect(screen.getByText("Restricted")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Appointments" }));
    expect(screen.getByText("No Appointments yet")).toBeInTheDocument(); // honest empty state, no invented data

    await user.click(screen.getByRole("tab", { name: "Consent and access history" }));
    expect(screen.getByText("Consent is managed by the patient")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Family members" }));
    expect(screen.getByText("Family management")).toBeInTheDocument();
  });

  it("loads the medical history only when the caller may see it", async () => {
    const clinical = detail({
      access: {
        ...detail().access,
        basis: "care_relationship",
        level: "clinical",
        canViewClinical: true,
        canWriteClinical: true,
      },
    });
    mockApi(
      {
        [`GET /api/v1/patients/${PATIENT}`]: () => clinical,
        [`GET /api/v1/patients/${PATIENT}/care-relationships`]: () => ({ items: [] }),
        [`GET /api/v1/patients/${PATIENT}/clinical-profile`]: () => ({
          allergies: ["Penicillin"],
          conditions: [],
          chronicDiseases: [],
          currentMedications: [],
          previousSurgeries: [],
          familyHistory: [],
          smokingStatus: "never",
          alcoholUse: null,
          accessibilityNeeds: null,
          pregnancyStatus: null,
          updatedAt: "2026-02-01T10:00:00.000Z",
          updatedByName: "Dr. Daniel Alvarez",
        }),
      },
      session("physician"),
    );
    renderAt(`/patients/${PATIENT}?tab=history`);
    expect(await screen.findByText("Penicillin")).toBeInTheDocument();
    expect(screen.getByText(/Dr\. Daniel Alvarez/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit medical history" })).toBeInTheDocument();
  });

  it("warns during an emergency access session", async () => {
    const emergency = detail({
      access: {
        ...detail().access,
        basis: "break_glass",
        level: "break_glass",
        canEdit: false,
        canViewClinical: true,
        expiresAt: "2099-01-01T12:00:00.000Z",
      },
    });
    mockApi(
      {
        [`GET /api/v1/patients/${PATIENT}`]: () => emergency,
        [`GET /api/v1/patients/${PATIENT}/care-relationships`]: () => ({ items: [] }),
      },
      session("physician"),
    );
    renderAt(`/patients/${PATIENT}`);
    expect(await screen.findByText("Emergency access is active")).toBeInTheDocument();
  });

  it("shows a neutral not-found page without revealing whether the patient exists", async () => {
    mockApi({
      [`GET /api/v1/patients/${PATIENT}`]: () => [
        404,
        { error: { code: "not_found", message: "Patient not found", requestId: "r" } },
      ],
    });
    renderAt(`/patients/${PATIENT}`);
    expect(await screen.findByText("Patient not found")).toBeInTheDocument();
  });

  it("opens the edit drawer with identity fields locked when only contact fields are editable", async () => {
    const self = detail({
      access: {
        ...detail().access,
        basis: "self",
        level: "self",
        editableFields: ["email", "address"],
        canViewClinical: true,
        canWriteClinical: true,
        canManageConsents: true,
        canManageFamily: true,
      },
    });
    mockApi({ [`GET /api/v1/patients/${PATIENT}`]: () => self }, session("patient"));
    renderAt(`/patients/${PATIENT}?tab=personal`, { portal: "patient" });
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole("button", { name: "Edit details" }));
    const drawer = await screen.findByRole("dialog", { name: "Edit details" });
    expect(within(drawer).getByLabelText(/First name/)).toBeDisabled();
    expect(within(drawer).getByLabelText(/Date of birth/)).toBeDisabled();
    expect(within(drawer).getByLabelText(/Email address/)).toBeEnabled();
    expect(within(drawer).getByText(/can only be changed by the clinic/)).toBeInTheDocument();
  });
});

describe("self-registration", () => {
  it("verifies the mobile first, then asks for details, account and consent", async () => {
    mockApi(
      {
        "POST /api/v1/patient-registration/otp": () => ({
          challengeId: "55555555-5555-4555-8555-555555555555",
          expiresInSeconds: 300,
        }),
      },
      session("patient"),
    );
    // Signed-out visitor: refresh fails.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        calls.push({
          method: init?.method ?? "GET",
          path,
          search: new URLSearchParams(),
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });
        if (path.endsWith("/auth/refresh"))
          return new Response(
            JSON.stringify({ error: { code: "unauthenticated", message: "x", requestId: "r" } }),
            { status: 401 },
          );
        return new Response(
          JSON.stringify({
            challengeId: "55555555-5555-4555-8555-555555555555",
            expiresInSeconds: 300,
          }),
          { status: 200 },
        );
      }),
    );
    renderAt("/register", {
      portal: "patient",
      pages: undefined,
      routes: [{ path: "/register", element: <SelfRegistrationPage />, public: true }],
    });
    const user = userEvent.setup({ delay: null });
    expect(
      await screen.findByRole("heading", { name: "Register as a patient" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Last name/)).not.toBeInTheDocument(); // details come after verification
    await user.type(screen.getByLabelText(/Mobile number/), "+12025550177");
    await user.click(screen.getByRole("button", { name: "Send code" }));

    expect(await screen.findByLabelText("6-digit code")).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith("/patient-registration/otp"))?.body).toEqual({
      mobile: "+12025550177",
    });
    expect(screen.getByLabelText(/Last name/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Mobile number/)).toBeDisabled(); // the verified number cannot change now
    expect(screen.getByLabelText(/privacy notice/)).toBeInTheDocument();
  });
});
