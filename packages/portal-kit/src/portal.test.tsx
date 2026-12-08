import { apiRoutes, type Session } from "@carebridge/contracts";
import { createDemoDashboardSource } from "@carebridge/demo-data";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiClientError } from "./api/client";
import { createApiDashboardSource } from "./dashboard/source";
import { PortalApp } from "./PortalApp";
import type { PortalConfig } from "./portal-config";

const ORG = "11111111-1111-4111-8111-111111111111";
const session = (role: "physician" | "clinic_admin" = "physician"): Session => ({
  accessToken: "access-1",
  expiresInSeconds: 900,
  user: {
    id: "22222222-2222-4222-8222-222222222222",
    email: "doc@demo.carebridge.test",
    fullName: "Dr. Daniel Alvarez",
    locale: "en",
  },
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

const config: PortalConfig = {
  portal: "physician",
  navigation: [
    { id: "dashboard", path: "/", labelKey: "nav.dashboard", icon: "dashboard" },
    {
      id: "patients",
      path: "/patients",
      labelKey: "nav.patients",
      icon: "users",
      permission: "patient:read",
    },
    {
      id: "lab-orders",
      path: "/lab-orders",
      labelKey: "nav.labOrders",
      icon: "flask",
      permission: "lab_order:read",
    },
  ],
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const unauthenticated = () =>
  json(401, { error: { code: "unauthenticated", message: "x", requestId: "r1" } });

function renderPortal(options: { demo?: boolean; path?: string } = {}) {
  return render(
    <PortalApp
      config={config}
      apiBaseUrl="http://api.test"
      dashboardSource={options.demo ? createDemoDashboardSource() : createApiDashboardSource()}
      router={(children) => (
        <MemoryRouter initialEntries={[options.path ?? "/"]}>{children}</MemoryRouter>
      )}
    />,
  );
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  window.localStorage.setItem("carebridge.locale", "en");
});
afterEach(() => vi.unstubAllGlobals());

describe("PortalApp", () => {
  it("redirects signed-out visitors to the login page and shows login errors", async () => {
    fetchMock.mockResolvedValueOnce(unauthenticated()); // session restore
    renderPortal();
    expect(await screen.findByRole("heading", { name: "CareBridge" })).toBeInTheDocument();
    expect(screen.getByText("Sign in to the Physician portal")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce(
      json(401, { error: { code: "invalid_credentials", message: "x", requestId: "r" } }),
    );
    await user.type(screen.getByLabelText("Email address"), "doc@demo.carebridge.test");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The email or password is incorrect.",
    );
  });

  it("signs in, shows only navigation the role is permitted to use, and labels demo data", async () => {
    fetchMock.mockResolvedValueOnce(unauthenticated());
    renderPortal({ demo: true });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email address"), "doc@demo.carebridge.test");
    await user.type(screen.getByLabelText("Password"), "password-123");
    fetchMock.mockResolvedValueOnce(json(200, session("physician")));
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByRole("heading", { name: "Welcome back, Dr. Daniel Alvarez" }),
    ).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(nav).toHaveTextContent("Patients");
    expect(nav).toHaveTextContent("Lab orders");
    expect(screen.getByText(/Demo data:/)).toBeInTheDocument();
    expect(await screen.findByText("Appointments today")).toBeInTheDocument();
    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://api.test/api/v1/auth/login");
  });

  it("hides navigation the active role lacks permission for", async () => {
    fetchMock.mockResolvedValueOnce(json(200, session("clinic_admin")));
    renderPortal();
    const nav = await screen.findByRole("navigation", { name: "Main navigation" });
    expect(nav).toHaveTextContent("Patients");
    expect(nav).not.toHaveTextContent("Lab orders"); // clinic_admin has no lab_order:read
  });

  it("shows an empty state instead of invented numbers when no demo data is configured", async () => {
    fetchMock.mockResolvedValueOnce(json(200, session()));
    renderPortal();
    expect(await screen.findByText("No data yet")).toBeInTheDocument();
    expect(screen.queryByText(/Demo data:/)).not.toBeInTheDocument();
  });

  it("switches language and text direction", async () => {
    fetchMock.mockResolvedValueOnce(json(200, session()));
    renderPortal();
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("Language"), "ar");
    await waitFor(() => expect(document.documentElement.dir).toBe("rtl"));
    expect(screen.getAllByText("لوحة المعلومات").length).toBeGreaterThan(0);
  });

  it("shows a not-found page inside the shell for unknown routes", async () => {
    fetchMock.mockResolvedValueOnce(json(200, session()));
    renderPortal({ path: "/does-not-exist" });
    expect(await screen.findByText("Page not found")).toBeInTheDocument();
  });

  it("signs out", async () => {
    fetchMock.mockResolvedValueOnce(json(200, session()));
    renderPortal();
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });
});

describe("ApiClient", () => {
  it("refreshes once on 401 and retries with the new token", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>)["Authorization"];
      calls.push(auth ?? "none");
      return auth === "Bearer fresh"
        ? json(200, { ...session(), accessToken: "x" } satisfies Session)
        : unauthenticated();
    }) as unknown as typeof fetch;
    let token = "stale";
    const refresh = vi.fn(async () => {
      token = "fresh";
      return token;
    });
    const client = new ApiClient({
      baseUrl: "http://api.test",
      getAccessToken: () => token,
      refreshAccessToken: refresh,
      fetchImpl,
    });
    await client.call(apiRoutes.me);
    expect(calls).toEqual(["Bearer stale", "Bearer fresh"]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("maps error envelopes, network failures and contract violations to ApiClientError", async () => {
    const make = (impl: () => Promise<Response>) =>
      new ApiClient({
        baseUrl: "http://api.test",
        getAccessToken: () => null,
        fetchImpl: vi.fn(impl) as unknown as typeof fetch,
      });

    await expect(
      make(async () =>
        json(403, { error: { code: "forbidden", message: "no", requestId: "abc" } }),
      ).call(apiRoutes.me),
    ).rejects.toMatchObject({ code: "forbidden", status: 403, requestId: "abc" });
    await expect(
      make(async () => {
        throw new TypeError("fail");
      }).call(apiRoutes.me),
    ).rejects.toMatchObject({ code: "network_error" });
    await expect(
      make(async () => json(200, { unexpected: true })).call(apiRoutes.me),
    ).rejects.toBeInstanceOf(ApiClientError);
  });
});
