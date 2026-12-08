import { apiRoutes } from "@carebridge/contracts";
import { asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { memberships, organizations, users } from "../../db/schema";
import { protectedRoute, requirePermission } from "../../http/routes";

export function registerOrganizationRoutes(app: FastifyInstance): void {
  const { db } = app.deps;

  protectedRoute(
    app,
    apiRoutes.listOrganizationMembers,
    {
      // Authorized against the organization in the URL, not the caller's active organization.
      authorize: ({ auth, params }) =>
        requirePermission(auth, "member:read", params.organizationId),
    },
    async ({ params }) => {
      const items = await db
        .select({
          userId: users.id,
          fullName: users.fullName,
          email: users.email,
          role: memberships.role,
          status: users.status,
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(eq(memberships.organizationId, params.organizationId))
        .orderBy(asc(users.fullName));
      return { items };
    },
  );

  protectedRoute(
    app,
    apiRoutes.listPlatformOrganizations,
    {
      authorize: ({ auth }) =>
        requirePermission(auth, "platform:organizations:manage", auth.activeOrganizationId),
    },
    async () => ({
      items: await db
        .select({
          id: organizations.id,
          name: organizations.name,
          slug: organizations.slug,
          type: organizations.type,
          status: organizations.status,
        })
        .from(organizations)
        .orderBy(asc(organizations.name)),
    }),
  );
}
