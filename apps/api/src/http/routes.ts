import {
  can,
  type Permission,
  type RouteBody,
  type RouteDefinition,
  type RouteParams,
  type RouteQuery,
  type RouteResponse,
} from "@carebridge/contracts";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ZodType } from "zod";
import type { AuthContext } from "../context";
import { forbidden, unauthenticated } from "./errors";

export interface PublicContext<R extends RouteDefinition> {
  request: FastifyRequest;
  reply: FastifyReply;
  body: RouteBody<R>;
  params: RouteParams<R>;
  query: RouteQuery<R>;
}

export interface ProtectedContext<R extends RouteDefinition> extends PublicContext<R> {
  auth: AuthContext;
}

export interface RateLimitOptions {
  max: number;
  timeWindow: string;
}

function parseInput<R extends RouteDefinition>(route: R, request: FastifyRequest) {
  // Zod errors are turned into the standard error envelope by the global error handler.
  const parse = (schema: ZodType | undefined, value: unknown) =>
    schema ? schema.parse(value) : undefined;
  return {
    body: parse(route.body, request.body) as RouteBody<R>,
    params: parse(route.params, request.params) as RouteParams<R>,
    query: parse(route.query, request.query) as RouteQuery<R>,
  };
}

/**
 * Registers a route straight from its contract definition. The response is parsed with the
 * contract schema, so fields that are not part of the contract can never leave the server.
 */
export function publicRoute<R extends RouteDefinition>(
  app: FastifyInstance,
  route: R,
  handler: (ctx: PublicContext<R>) => Promise<RouteResponse<R>>,
  options: { rateLimit?: RateLimitOptions } = {},
): void {
  app.route({
    method: route.method,
    url: route.path,
    ...(options.rateLimit ? { config: { rateLimit: options.rateLimit } } : {}),
    handler: async (request, reply) => {
      const input = parseInput(route, request);
      const result = await handler({ request, reply, ...input });
      return route.response.parse(result);
    },
  });
}

export function protectedRoute<R extends RouteDefinition>(
  app: FastifyInstance,
  route: R,
  options: { authorize?: (ctx: ProtectedContext<R>) => void; rateLimit?: RateLimitOptions },
  handler: (ctx: ProtectedContext<R>) => Promise<RouteResponse<R>>,
): void {
  app.route({
    method: route.method,
    url: route.path,
    ...(options.rateLimit ? { config: { rateLimit: options.rateLimit } } : {}),
    handler: async (request, reply) => {
      const header = request.headers.authorization;
      if (!header?.startsWith("Bearer ")) throw unauthenticated();
      const auth = await app.deps.auth.authenticate(header.slice("Bearer ".length));
      const input = parseInput(route, request);
      const ctx: ProtectedContext<R> = { request, reply, auth, ...input };
      options.authorize?.(ctx);
      return route.response.parse(await handler(ctx));
    },
  });
}

/** Organization-level check: the permission must come from a role held in `organizationId`. */
export function requirePermission(
  auth: AuthContext,
  permission: Permission,
  organizationId: string,
): void {
  if (!can(auth.subject, permission, organizationId)) throw forbidden();
}
