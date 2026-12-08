import type { MergeRequest, Session } from "@carebridge/contracts";
import { PortalApp, type PortalConfig } from "@carebridge/portal-kit";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MergeRequestsCard } from "./MergeRequestsCard";

const ORG = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const OTHER_ADMIN = "55555555-5555-4555-8555-555555555555";
const REQUEST_ID = "66666666-6666-4666-8666-666666666666";
const A = "33333333-3333-4333-8333-333333333333";
const B = "44444444-4444-4444-8444-444444444444";

const session = (portal: "super_admin" | "patient"): Session => ({
  accessToken: "token",
  expiresInSeconds: 900,
  user: { id: ME, email: "a@demo.carebridge.test", fullName: "Ada Admin", locale: "en" },
  memberships: [
    {
      organizationId: ORG,
      organizationName: "CareBridge Platform",
      organizationType: "platform",
      role: portal === "super_admin" ? "super_admin" : "patient",
    },
  ],
  activeOrganizationId: ORG,
});

const mergeRequest = (requestedByUserId: string): MergeRequest => ({
  id: REQUEST_ID,
  kind: "merge",
  status: "pending",
  reason: "Same person registered twice at the front desk",
  requestedByName: requestedByUserId === ME ? "Ada Admin" : "Bo Second",
  requestedByUserId,
  requestedAt: "2026-02-01T09:00:00.000Z",
  decidedByName: null,
  decidedAt: null,
  decisionNote: null,
  survivor: { id: A, patientCode: "PAT-2026-000001", fullName: "Maya Okafor" },
  duplicate: { id: B, patientCode: "PAT-2026-000002", fullName: "Maya Okafor" },
  historyId: null,
  moved: null,
});

type Handler = (body: unknown) => unknown;
let calls: { method: string; path: string; body: unknown }[];

function mockApi(handlers: Record<string, Handler>, who: Session | null) {
  const respond = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, path: url.pathname, body });
      if (url.pathname === "/api/v1/auth/refresh")
        return who
          ? respond(200, who)
          : respond(401, { error: { code: "unauthenticated", message: "x", requestId: "r" } });
      const handler = handlers[`${method} ${url.pathname}`];
      if (!handler)
        return respond(404, { error: { code: "not_found", message: "x", requestId: "r" } });
      return respond(200, handler(body));
    }),
  );
}

function renderPortal(config: Partial<PortalConfig> & Pick<PortalConfig, "portal">, path = "/") {
  return render(
    <PortalApp
      config={{ navigation: [], pages: {}, ...config }}
      apiBaseUrl="http://api.test"
      router={(children) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>}
    />,
  );
}

beforeEach(() => {
  calls = [];
  window.localStorage.setItem("carebridge.locale", "en");
});

describe("merge requests (two-person rule)", () => {
  const page = <MergeRequestsCard refreshKey={0} onChanged={() => undefined} />;
  const config = {
    portal: "super_admin" as const,
    navigation: [
      { id: "x", path: "/merge", labelKey: "nav.patients" as const, icon: "users" as const },
    ],
    pages: { x: page },
  };
  const lists = {
    "GET /api/v1/platform/merge-history": () => ({ items: [] }),
  };

  it("does not let the requester approve their own request", async () => {
    mockApi(
      {
        ...lists,
        "GET /api/v1/platform/merge-requests": () => ({
          items: [mergeRequest(ME)],
          page: 1,
          pageSize: 25,
          total: 1,
        }),
      },
      session("super_admin"),
    );
    renderPortal(config, "/merge");
    const table = await screen.findByRole("table", { name: "Merge requests" });
    expect(within(table).getByText(/Another administrator must decide/)).toBeInTheDocument();
    expect(within(table).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(within(table).getByRole("button", { name: "Cancel request" })).toBeInTheDocument();
  });

  it("lets a different administrator approve", async () => {
    mockApi(
      {
        ...lists,
        "GET /api/v1/platform/merge-requests": () => ({
          items: [mergeRequest(OTHER_ADMIN)],
          page: 1,
          pageSize: 25,
          total: 1,
        }),
        [`POST /api/v1/platform/merge-requests/${REQUEST_ID}/approve`]: () => ({
          ...mergeRequest(OTHER_ADMIN),
          status: "approved",
        }),
      },
      session("super_admin"),
    );
    renderPortal(config, "/merge");
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(calls.some((c) => c.path.endsWith(`/${REQUEST_ID}/approve`))).toBe(true),
    );
    expect(await screen.findByText("Request approved and applied.")).toBeInTheDocument();
  });
});

describe("mobile-code sign-in", () => {
  const challengeId = "77777777-7777-4777-8777-777777777777";
  const patientConfig = { portal: "patient" as const };

  it("is hidden when the server has it switched off", async () => {
    mockApi({ "GET /api/v1/auth/methods": () => ({ password: true, otp: false }) }, null);
    renderPortal(patientConfig, "/login");
    await screen.findByLabelText("Email address");
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/auth/methods"))).toBe(true));
    expect(screen.queryByRole("button", { name: "Sign in with a mobile code" })).toBeNull();
  });

  it("asks for a mobile number, then the code, and starts the session", async () => {
    mockApi(
      {
        "GET /api/v1/auth/methods": () => ({ password: true, otp: true }),
        "POST /api/v1/auth/otp/request": () => ({ challengeId, expiresInSeconds: 300 }),
        "POST /api/v1/auth/otp/verify": () => session("patient"),
      },
      null,
    );
    renderPortal(patientConfig, "/login");
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole("button", { name: "Sign in with a mobile code" }));
    await user.type(screen.getByLabelText(/Mobile number/), "+91 98765 43210");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    await user.type(await screen.findByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
    await waitFor(() => {
      const verify = calls.find((c) => c.path.endsWith("/auth/otp/verify"));
      expect(verify?.body).toEqual({ challengeId, code: "123456", portal: "patient" });
    });
    const request = calls.find((c) => c.path.endsWith("/auth/otp/request"));
    expect(request?.body).toEqual({ mobile: "+919876543210", portal: "patient" });
  });
});
