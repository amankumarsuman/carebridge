import {
  apiRoutes,
  permissionsIn,
  type Membership,
  type Permission,
  type Portal,
  type Session,
} from "@carebridge/contracts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiClient } from "../api/client";

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

export interface AuthContextValue {
  status: AuthStatus;
  session: Session | null;
  activeMembership: Membership | null;
  permissions: readonly Permission[];
  can(permission: Permission): boolean;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  switchOrganization(organizationId: string): Promise<void>;
  /** Starts a session the server already created (for example right after self-registration). */
  adoptSession(session: Session): void;
  api: ApiClient;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  portal,
  apiBaseUrl,
  children,
}: {
  portal: Portal;
  apiBaseUrl: string;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [session, setSession] = useState<Session | null>(null);
  // The access token lives in memory only. The refresh token is an httpOnly cookie.
  const tokenRef = useRef<string | null>(null);
  const refreshInFlight = useRef<Promise<string | null> | null>(null);

  const applySession = useCallback((next: Session | null) => {
    tokenRef.current = next?.accessToken ?? null;
    setSession(next);
    setStatus(next ? "authenticated" : "unauthenticated");
  }, []);

  const { api, refresh } = useMemo(() => {
    // Single-flight: concurrent 401s (or React StrictMode's double effect) share one refresh,
    // because refresh tokens rotate and a second concurrent call would look like token reuse.
    const refresh = (): Promise<string | null> => {
      refreshInFlight.current ??= client
        .call(apiRoutes.refresh, { body: { portal } })
        .then((next) => {
          applySession(next);
          return next.accessToken;
        })
        .catch(() => {
          applySession(null);
          return null;
        })
        .finally(() => {
          refreshInFlight.current = null;
        });
      return refreshInFlight.current;
    };
    const client: ApiClient = new ApiClient({
      baseUrl: apiBaseUrl,
      getAccessToken: () => tokenRef.current,
      refreshAccessToken: refresh,
    });
    return { api: client, refresh };
  }, [apiBaseUrl, portal, applySession]);

  useEffect(() => {
    // Restore the session from the httpOnly refresh cookie on page load.
    void refresh();
  }, [refresh]);
  const login = useCallback(
    async (email: string, password: string) => {
      applySession(await api.call(apiRoutes.login, { body: { email, password, portal } }));
    },
    [api, portal, applySession],
  );

  const logout = useCallback(async () => {
    try {
      await api.call(apiRoutes.logout, { body: { portal } });
    } finally {
      applySession(null);
    }
  }, [api, portal, applySession]);

  const switchOrganization = useCallback(
    async (organizationId: string) => {
      applySession(await api.call(apiRoutes.switchOrganization, { body: { organizationId } }));
    },
    [api, applySession],
  );

  const value = useMemo<AuthContextValue>(() => {
    const activeMembership =
      session?.memberships.find((m) => m.organizationId === session.activeOrganizationId) ?? null;
    const permissions = session
      ? permissionsIn(
          { userId: session.user.id, memberships: session.memberships },
          session.activeOrganizationId,
        )
      : [];
    return {
      status,
      session,
      activeMembership,
      permissions,
      can: (permission) => permissions.includes(permission),
      login,
      logout,
      switchOrganization,
      adoptSession: applySession,
      api,
    };
  }, [status, session, login, logout, switchOrganization, applySession, api]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
