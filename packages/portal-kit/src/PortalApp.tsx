import { I18nProvider, useI18n } from "@carebridge/i18n/react";
import { Spinner } from "@carebridge/ui";
import { useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthProvider";
import {
  DashboardSourceProvider,
  createApiDashboardSource,
  type PortalDashboardSource,
} from "./dashboard/source";
import { EnvironmentBanner } from "./layout/EnvironmentBanner";
import { PortalLayout } from "./layout/PortalLayout";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { ComingSoonPage, NotFoundPage } from "./pages/StatusPages";
import type { PortalConfig } from "./portal-config";
import "@carebridge/ui/styles.css";

export interface PortalAppProps {
  config: PortalConfig;
  apiBaseUrl: string;
  dashboardSource?: PortalDashboardSource;
  demoAccountEmails?: readonly string[];
  /** Test seam: render without BrowserRouter. */
  router?: (children: ReactNode) => ReactNode;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { t } = useI18n();
  if (status === "loading") {
    return (
      <div className="cb-auth">
        <Spinner label={t("common.loading")} />
      </div>
    );
  }
  return status === "authenticated" ? children : <Navigate to="/login" replace />;
}

function PortalRoutes({
  config,
  demoAccountEmails,
}: Pick<PortalAppProps, "config" | "demoAccountEmails">) {
  const { t } = useI18n();
  useEffect(() => {
    document.documentElement.dataset["portal"] = config.portal;
    document.title = `${t(`portal.${config.portal}.name`)} · ${t("app.name")}`;
  }, [config.portal, t]);

  return (
    <Routes>
      {config.routes
        ?.filter((r) => r.public)
        .map((r) => (
          <Route key={r.path} path={r.path} element={r.element} />
        ))}
      <Route
        path="/login"
        element={
          <LoginPage
            portal={config.portal}
            demoAccountEmails={demoAccountEmails}
            registrationPath={config.registrationPath}
          />
        }
      />
      <Route
        element={
          <RequireAuth>
            <PortalLayout config={config} />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage config={config} />} />
        {config.navigation
          .filter((item) => item.path !== "/")
          .map((item) => (
            <Route
              key={item.id}
              path={item.path}
              element={config.pages?.[item.id] ?? <ComingSoonPage item={item} />}
            />
          ))}
        {config.routes
          ?.filter((r) => !r.public)
          .map((r) => (
            <Route key={r.path} path={r.path} element={r.element} />
          ))}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export function PortalApp({
  config,
  apiBaseUrl,
  dashboardSource = createApiDashboardSource(),
  demoAccountEmails,
  router = (children) => <BrowserRouter>{children}</BrowserRouter>,
}: PortalAppProps) {
  return (
    <I18nProvider>
      <EnvironmentBanner />
      <AuthProvider portal={config.portal} apiBaseUrl={apiBaseUrl}>
        <DashboardSourceProvider value={dashboardSource}>
          {router(<PortalRoutes config={config} demoAccountEmails={demoAccountEmails} />)}
        </DashboardSourceProvider>
      </AuthProvider>
    </I18nProvider>
  );
}

export function mountPortal(
  props: PortalAppProps,
  container: HTMLElement | null = document.getElementById("root"),
) {
  if (!container) throw new Error("Missing #root element");
  createRoot(container).render(<PortalApp {...props} />);
}
