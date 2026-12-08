import { API_PREFIX, apiRoutes, type Portal } from "@carebridge/contracts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { protectedRoute, publicRoute } from "../../http/routes";
import type { RequestMeta } from "./auth.service";

const cookieName = (portal: Portal) => `cb_refresh_${portal}`;

export const meta = (request: FastifyRequest): RequestMeta => ({
  requestId: request.id,
  ip: request.ip,
});

export function setRefreshCookie(
  app: FastifyInstance,
  reply: FastifyReply,
  portal: Portal,
  token: string,
) {
  const { config } = app.deps;
  reply.setCookie(cookieName(portal), token, {
    httpOnly: true,
    // Portals live on different ports/subdomains of the same site, so Strict still works for XHR
    // to the API while blocking cross-site requests (CSRF).
    sameSite: "strict",
    secure: config.isProduction,
    path: `${API_PREFIX}/auth`,
    maxAge: config.REFRESH_TOKEN_TTL_SECONDS,
  });
}

export function registerAuthRoutes(app: FastifyInstance): void {
  const { auth, config, otpLogin } = app.deps;

  publicRoute(
    app,
    apiRoutes.login,
    async ({ request, reply, body }) => {
      const { session, refreshToken } = await auth.login(body, meta(request));
      setRefreshCookie(app, reply, body.portal, refreshToken);
      return session;
    },
    { rateLimit: { max: config.LOGIN_RATE_LIMIT_MAX, timeWindow: "1 minute" } },
  );

  publicRoute(app, apiRoutes.refresh, async ({ request, reply, body }) => {
    const { session, refreshToken } = await auth.refresh(
      { portal: body.portal, refreshToken: request.cookies[cookieName(body.portal)] },
      meta(request),
    );
    setRefreshCookie(app, reply, body.portal, refreshToken);
    return session;
  });

  publicRoute(app, apiRoutes.logout, async ({ request, reply, body }) => {
    await auth.logout(request.cookies[cookieName(body.portal)], meta(request));
    reply.clearCookie(cookieName(body.portal), { path: `${API_PREFIX}/auth` });
    return { ok: true as const };
  });

  publicRoute(app, apiRoutes.authMethods, () =>
    Promise.resolve({ password: true as const, otp: otpLogin.enabled }),
  );

  publicRoute(
    app,
    apiRoutes.requestOtpLogin,
    ({ request, body }) => otpLogin.request(body, meta(request)),
    {
      rateLimit: { max: config.OTP_RATE_LIMIT_MAX, timeWindow: "1 minute" },
    },
  );

  publicRoute(
    app,
    apiRoutes.verifyOtpLogin,
    async ({ request, reply, body }) => {
      const { session, refreshToken } = await otpLogin.verify(body, meta(request));
      setRefreshCookie(app, reply, body.portal, refreshToken);
      return session;
    },
    { rateLimit: { max: config.OTP_RATE_LIMIT_MAX * 2, timeWindow: "1 minute" } },
  );

  protectedRoute(app, apiRoutes.me, {}, ({ auth: context }) => auth.me(context));

  protectedRoute(app, apiRoutes.switchOrganization, {}, ({ auth: context, body, request }) =>
    auth.switchOrganization(context, body.organizationId, meta(request)),
  );
}
