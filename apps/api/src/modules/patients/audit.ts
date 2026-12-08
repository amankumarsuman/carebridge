import type { AccessBasis, Role } from "@carebridge/contracts";
import type { AuthContext } from "../../context";
import { auditEvents, patientAccessLogs } from "../../db/schema";
import type { RequestMeta } from "../auth/auth.service";
import type { Db } from "./util";

type Metadata = Record<string, string | number | boolean | null>;

export function roleIn(auth: AuthContext | null): Role | null {
  return (
    auth?.memberships.find((m) => m.organizationId === auth.activeOrganizationId)?.role ?? null
  );
}

/**
 * Appends to the per-patient access trail. Metadata names *what* happened (fields changed, document id),
 * never clinical content or values.
 */
export async function logPatientAccess(
  db: Db,
  entry: {
    patientId: string;
    auth: AuthContext | null;
    action: string;
    basis: AccessBasis | null;
    outcome?: "allowed" | "denied";
    alert?: boolean;
    meta: RequestMeta;
    metadata?: Metadata;
  },
): Promise<void> {
  await db.insert(patientAccessLogs).values({
    patientId: entry.patientId,
    actorUserId: entry.auth?.userId ?? null,
    actorOrganizationId: entry.auth?.activeOrganizationId ?? null,
    actorRole: roleIn(entry.auth),
    action: entry.action,
    basis: entry.basis,
    outcome: entry.outcome ?? "allowed",
    alert: entry.alert ?? false,
    requestId: entry.meta.requestId,
    ipAddress: entry.meta.ip,
    metadata: entry.metadata ?? null,
  });
}

/** For events that are not about one patient (searches, duplicate checks). */
export async function logAudit(
  db: Db,
  entry: {
    auth: AuthContext | null;
    action: string;
    outcome?: "success" | "failure";
    meta: RequestMeta;
    metadata?: Metadata;
  },
): Promise<void> {
  await db.insert(auditEvents).values({
    action: entry.action,
    outcome: entry.outcome ?? "success",
    actorUserId: entry.auth?.userId ?? null,
    organizationId: entry.auth?.activeOrganizationId ?? null,
    requestId: entry.meta.requestId,
    ipAddress: entry.meta.ip,
    metadata: entry.metadata ?? null,
  });
}
