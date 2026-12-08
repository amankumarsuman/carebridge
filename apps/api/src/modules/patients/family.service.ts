import {
  PRIVACY_NOTICE_VERSION,
  type AddFamilyMemberSchema,
  type FamilyInvitationCreateSchema,
} from "@carebridge/contracts";
import { and, asc, desc, eq, gt, isNotNull, isNull, or, count } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { AuthContext } from "../../context";
import { patientFamilyInvitations, patientFamilyMembers, patients } from "../../db/schema";
import { AppError, forbidden } from "../../http/errors";
import type { RequestMeta } from "../auth/auth.service";
import { logPatientAccess } from "./audit";
import { createPatientRecord, recordConsent, requireAccess } from "./records";
import { computeAge, type Db } from "./util";

type AddFamilyInput = z.infer<typeof AddFamilyMemberSchema>;
type InviteInput = z.infer<typeof FamilyInvitationCreateSchema>;

const INVITATION_DAYS = 14;
const MAX_PENDING_INVITATIONS = 20;

/** Family management. Children: guardian workflow. Adults: invitation, acceptance, revocation. */
export class FamilyService {
  constructor(private readonly db: Db) {}

  /** A representative link grants access only if it is a guardianship or the adult accepted. */
  private readonly effective = or(
    eq(patientFamilyMembers.representation, "guardian"),
    and(
      eq(patientFamilyMembers.representation, "authorized_representative"),
      isNotNull(patientFamilyMembers.authorizedByMemberAt),
    ),
  );

  async list(auth: AuthContext, meta: RequestMeta, patientId: string) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "family.list",
      need: "family",
      log: false,
    });
    const rows = await this.db
      .select({ link: patientFamilyMembers, member: patients })
      .from(patientFamilyMembers)
      .innerJoin(patients, eq(patients.id, patientFamilyMembers.memberPatientId))
      .where(
        and(
          eq(patientFamilyMembers.ownerPatientId, patient.id),
          isNull(patientFamilyMembers.endedAt),
          this.effective,
        ),
      )
      .orderBy(asc(patients.fullName));
    return {
      items: rows.map(({ link, member }) => ({
        linkId: link.id,
        patientId: member.id,
        patientCode: member.patientCode,
        fullName: member.fullName,
        age: computeAge(member.dateOfBirth),
        relationship: link.relationship,
        representation: link.representation,
        startedAt: link.startedAt.toISOString(),
      })),
    };
  }

  /** Adds a child the manager is the guardian of. Adults cannot be added this way: they must accept an invitation. */
  async add(auth: AuthContext, meta: RequestMeta, ownerPatientId: string, input: AddFamilyInput) {
    const { patient: owner } = await requireAccess(this.db, auth, ownerPatientId, meta, {
      action: "family.add",
      need: "family",
      log: false,
    });
    const age = computeAge(input.member.dateOfBirth);
    if (age >= 18) {
      throw new AppError("validation_failed", "Adults must be invited and must accept", [
        {
          path: "member.dateOfBirth",
          message:
            "Invite adults from the invitation form. They decide whether you may manage their record.",
        },
      ]);
    }

    const now = new Date();
    const result = await this.db.transaction(async (tx) => {
      const record = await createPatientRecord(
        tx,
        { ...input.member },
        { createdBy: auth.userId, now },
      );
      await recordConsent(tx, {
        patientId: record.id,
        purpose: "privacy_notice",
        noticeVersion: PRIVACY_NOTICE_VERSION,
        method: "representative",
        grantedByUserId: auth.userId,
      });
      const [link] = await tx
        .insert(patientFamilyMembers)
        .values({
          ownerPatientId: owner.id,
          memberPatientId: record.id,
          relationship: input.relationship,
          representation: "guardian",
          createdBy: auth.userId,
        })
        .returning();
      if (!link) throw new Error("Failed to link family member");
      return { record, link };
    });

    await logPatientAccess(this.db, {
      patientId: owner.id,
      auth,
      action: "family.add",
      basis: "self",
      meta,
      metadata: { memberPatientId: result.record.id },
    });
    await logPatientAccess(this.db, {
      patientId: result.record.id,
      auth,
      action: "patient.created_as_family_member",
      basis: "self",
      meta,
    });
    return {
      linkId: result.link.id,
      patientId: result.record.id,
      patientCode: result.record.patientCode,
      fullName: `${input.member.firstName} ${input.member.lastName}`.trim(),
      age,
      relationship: result.link.relationship,
      representation: result.link.representation,
      startedAt: result.link.startedAt.toISOString(),
    };
  }

  /** The manager stops managing. The member's record is kept; only the manager's access ends. */
  async end(auth: AuthContext, meta: RequestMeta, ownerPatientId: string, linkId: string) {
    const { patient: owner } = await requireAccess(this.db, auth, ownerPatientId, meta, {
      action: "family.end",
      need: "family",
    });
    const rows = await this.db
      .update(patientFamilyMembers)
      .set({ endedAt: new Date(), revokedBy: auth.userId })
      .where(
        and(
          eq(patientFamilyMembers.id, linkId),
          eq(patientFamilyMembers.ownerPatientId, owner.id),
          isNull(patientFamilyMembers.endedAt),
        ),
      )
      .returning({ id: patientFamilyMembers.id });
    if (!rows.length) throw new AppError("not_found", "Family link not found");
    return { ok: true as const };
  }

  // ---- adults: invitation → acceptance → revocation ------------------------------------------

  /**
   * Always answers the same way, so nobody can use it to find out who is registered. The invitation is
   * only matched to a person when the Patient ID **and** date of birth belong to an adult with an account.
   */
  async invite(auth: AuthContext, meta: RequestMeta, ownerPatientId: string, input: InviteInput) {
    const { patient: owner } = await requireAccess(this.db, auth, ownerPatientId, meta, {
      action: "family.invite",
      need: "family",
      log: false,
    });
    const [pending] = await this.db
      .select({ n: count() })
      .from(patientFamilyInvitations)
      .where(
        and(
          eq(patientFamilyInvitations.ownerPatientId, owner.id),
          eq(patientFamilyInvitations.status, "pending"),
          gt(patientFamilyInvitations.expiresAt, new Date()),
        ),
      );
    if ((pending?.n ?? 0) >= MAX_PENDING_INVITATIONS) {
      throw new AppError("rate_limited", "Too many pending invitations. Cancel some first.");
    }

    const code = input.inviteePatientCode.trim().toUpperCase();
    const [match] = await this.db
      .select({ id: patients.id, dob: patients.dateOfBirth })
      .from(patients)
      .where(
        and(
          eq(patients.patientCode, code),
          eq(patients.dateOfBirth, input.inviteeDateOfBirth),
          eq(patients.status, "active"),
          isNotNull(patients.userId),
        ),
      );
    const invitee =
      match && match.id !== owner.id && computeAge(match.dob) >= 18 ? match : undefined;

    let skip = false;
    if (invitee) {
      const [link] = await this.db
        .select({ id: patientFamilyMembers.id })
        .from(patientFamilyMembers)
        .where(
          and(
            eq(patientFamilyMembers.ownerPatientId, owner.id),
            eq(patientFamilyMembers.memberPatientId, invitee.id),
            isNull(patientFamilyMembers.endedAt),
          ),
        );
      const [open] = await this.db
        .select({ id: patientFamilyInvitations.id })
        .from(patientFamilyInvitations)
        .where(
          and(
            eq(patientFamilyInvitations.ownerPatientId, owner.id),
            eq(patientFamilyInvitations.inviteePatientId, invitee.id),
            eq(patientFamilyInvitations.status, "pending"),
            gt(patientFamilyInvitations.expiresAt, new Date()),
          ),
        );
      skip = Boolean(link || open);
    }
    if (!skip) {
      await this.db.insert(patientFamilyInvitations).values({
        ownerPatientId: owner.id,
        inviteePatientId: invitee?.id ?? null,
        inviteeCodeEntered: code,
        relationship: input.relationship,
        expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000),
        createdBy: auth.userId,
      });
    }
    await logPatientAccess(this.db, {
      patientId: owner.id,
      auth,
      action: "family.invite",
      basis: "self",
      meta,
    });
    return { ok: true as const };
  }

  async listInvitations(auth: AuthContext, meta: RequestMeta, patientId: string) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "family.invitations",
      need: "family",
      log: false,
    });
    const inviter = alias(patients, "inviter");
    const now = Date.now();
    const status = (row: typeof patientFamilyInvitations.$inferSelect) =>
      row.status === "pending" && row.expiresAt.getTime() <= now
        ? ("expired" as const)
        : row.status;

    const outgoing = await this.db
      .select()
      .from(patientFamilyInvitations)
      .where(eq(patientFamilyInvitations.ownerPatientId, patient.id))
      .orderBy(desc(patientFamilyInvitations.createdAt))
      .limit(50);
    const incoming = await this.db
      .select({ invitation: patientFamilyInvitations, inviterName: inviter.fullName })
      .from(patientFamilyInvitations)
      .innerJoin(inviter, eq(inviter.id, patientFamilyInvitations.ownerPatientId))
      .where(eq(patientFamilyInvitations.inviteePatientId, patient.id))
      .orderBy(desc(patientFamilyInvitations.createdAt))
      .limit(50);

    return {
      items: [
        ...outgoing.map((r) => ({
          id: r.id,
          direction: "outgoing" as const,
          status: status(r),
          relationship: r.relationship,
          otherParty: r.inviteeCodeEntered,
          createdAt: r.createdAt.toISOString(),
          expiresAt: r.expiresAt.toISOString(),
        })),
        ...incoming.map(({ invitation: r, inviterName }) => ({
          id: r.id,
          direction: "incoming" as const,
          status: status(r),
          relationship: r.relationship,
          otherParty: inviterName,
          createdAt: r.createdAt.toISOString(),
          expiresAt: r.expiresAt.toISOString(),
        })),
      ],
    };
  }

  /** The invited adult decides. Accepting is the explicit authorization; nothing grants access before it. */
  async respond(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    invitationId: string,
    decision: "accept" | "decline",
  ) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "family.invitation_respond",
      need: "family",
    });
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const [invitation] = await tx
        .select()
        .from(patientFamilyInvitations)
        .where(
          and(
            eq(patientFamilyInvitations.id, invitationId),
            eq(patientFamilyInvitations.inviteePatientId, patient.id),
            eq(patientFamilyInvitations.status, "pending"),
            gt(patientFamilyInvitations.expiresAt, now),
          ),
        )
        .for("update");
      if (!invitation) throw new AppError("not_found", "Invitation not found or expired");

      if (decision === "accept") {
        const [existing] = await tx
          .select({ id: patientFamilyMembers.id })
          .from(patientFamilyMembers)
          .where(
            and(
              eq(patientFamilyMembers.ownerPatientId, invitation.ownerPatientId),
              eq(patientFamilyMembers.memberPatientId, patient.id),
              isNull(patientFamilyMembers.endedAt),
            ),
          );
        if (existing) {
          await tx
            .update(patientFamilyMembers)
            .set({ authorizedByMemberAt: now, authorizationAttestedAt: now })
            .where(eq(patientFamilyMembers.id, existing.id));
        } else {
          await tx.insert(patientFamilyMembers).values({
            ownerPatientId: invitation.ownerPatientId,
            memberPatientId: patient.id,
            relationship: invitation.relationship,
            representation: "authorized_representative",
            authorizationAttestedAt: now,
            authorizedByMemberAt: now,
            createdBy: invitation.createdBy,
          });
        }
      }
      await tx
        .update(patientFamilyInvitations)
        .set({
          status: decision === "accept" ? "accepted" : "declined",
          respondedAt: now,
          respondedBy: auth.userId,
        })
        .where(eq(patientFamilyInvitations.id, invitation.id));
    });
    await logPatientAccess(this.db, {
      patientId: patient.id,
      auth,
      action:
        decision === "accept" ? "family.representative_authorized" : "family.invitation_declined",
      basis: "self",
      meta,
    });
    return { ok: true as const };
  }

  async cancelInvitation(
    auth: AuthContext,
    meta: RequestMeta,
    ownerPatientId: string,
    invitationId: string,
  ) {
    const { patient } = await requireAccess(this.db, auth, ownerPatientId, meta, {
      action: "family.invitation_cancel",
      need: "family",
      log: false,
    });
    const rows = await this.db
      .update(patientFamilyInvitations)
      .set({ status: "cancelled", respondedAt: new Date(), respondedBy: auth.userId })
      .where(
        and(
          eq(patientFamilyInvitations.id, invitationId),
          eq(patientFamilyInvitations.ownerPatientId, patient.id),
          eq(patientFamilyInvitations.status, "pending"),
        ),
      )
      .returning({ id: patientFamilyInvitations.id });
    if (!rows.length) throw new AppError("not_found", "Invitation not found");
    return { ok: true as const };
  }

  /** People who currently manage this patient's record. */
  async listRepresentatives(auth: AuthContext, meta: RequestMeta, patientId: string) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "family.representatives",
      need: "family",
      log: false,
    });
    const manager = alias(patients, "manager");
    const rows = await this.db
      .select({ link: patientFamilyMembers, managerName: manager.fullName })
      .from(patientFamilyMembers)
      .innerJoin(manager, eq(manager.id, patientFamilyMembers.ownerPatientId))
      .where(
        and(
          eq(patientFamilyMembers.memberPatientId, patient.id),
          isNull(patientFamilyMembers.endedAt),
          this.effective,
        ),
      )
      .orderBy(asc(manager.fullName));
    return {
      items: rows.map(({ link, managerName }) => ({
        linkId: link.id,
        fullName: managerName,
        relationship: link.relationship,
        representation: link.representation,
        startedAt: link.startedAt.toISOString(),
      })),
    };
  }

  /** The adult withdraws a representative's authority. Immediate, audited, and no one else needs to agree. */
  async revokeRepresentative(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    linkId: string,
  ) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "family.representative_revoke",
      need: "family",
    });
    const [link] = await this.db
      .select()
      .from(patientFamilyMembers)
      .where(
        and(
          eq(patientFamilyMembers.id, linkId),
          eq(patientFamilyMembers.memberPatientId, patient.id),
          isNull(patientFamilyMembers.endedAt),
        ),
      );
    if (!link) throw new AppError("not_found", "Representative not found");
    if (link.representation === "guardian")
      throw forbidden("Guardianship is ended through the clinic, not here");
    await this.db
      .update(patientFamilyMembers)
      .set({ endedAt: new Date(), revokedBy: auth.userId })
      .where(eq(patientFamilyMembers.id, link.id));
    await logPatientAccess(this.db, {
      patientId: patient.id,
      auth,
      action: "family.representative_revoked",
      basis: "self",
      meta,
    });
    return { ok: true as const };
  }
}
