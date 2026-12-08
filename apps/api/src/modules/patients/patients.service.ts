import {
  BREAK_GLASS_MINUTES,
  BREAK_GLASS_REAUTH_WINDOW_HOURS,
  PRIVACY_NOTICE_VERSION,
  PatientListQuerySchema,
  can,
  type ClinicalProfile,
  type DuplicateCheck,
  type DuplicateMatch,
  type IdentifierInput,
  type LinkPatientSchema,
  type PatientDetail,
  type PatientListQuery,
  type PatientRegistration,
  type PatientUpdate,
  type SelfRegistration,
  type Session,
} from "@carebridge/contracts";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { AppConfig } from "../../config";
import type { AuthContext } from "../../context";
import {
  memberships,
  organizations,
  patientAddresses,
  patientCareRelationships,
  patientClinicalProfiles,
  patientConsents,
  patientContacts,
  patientEmergencyContacts,
  patientIdentifiers,
  patientOrganizations,
  patients,
  users,
} from "../../db/schema";
import { AppError, forbidden } from "../../http/errors";
import { requirePermission } from "../../http/routes";
import type { SmsGateway } from "../../infra/sms";
import { hashPassword } from "../../security/password";
import type { AuthService, RequestMeta } from "../auth/auth.service";
import { logAudit, logPatientAccess } from "./audit";
import { classifyMatch, namesSimilar, reasonsFrom, type MatchSignals } from "./duplicates";
import { normalizeIdentifier, type NormalizedIdentifier } from "./identity";
import type { OtpService } from "./otp";
import {
  addIdentifiers,
  associateOrganization,
  buildPatientDetail,
  createPatientRecord,
  isUniqueViolation,
  recordConsent,
  requireAccess,
  startCareRelationship,
} from "./records";
import {
  buildFullName,
  computeAge,
  escapeLike,
  maskMobile,
  maskName,
  normalizeEmail,
  type Db,
} from "./util";

export interface PatientDeps {
  db: Db;
  config: AppConfig;
  sms: SmsGateway;
  otp: OtpService;
  auth: AuthService;
  log: { warn(obj: unknown, msg?: string): void };
}

type LinkInput = z.infer<typeof LinkPatientSchema>;

const CONFLICT_GENERIC =
  "The record could not be created. Contact support if this keeps happening.";

export class PatientService {
  constructor(private readonly deps: PatientDeps) {}

  private get db() {
    return this.deps.db;
  }

  // ---------------------------------------------------------------------------------------
  // Duplicate detection and lookup
  // ---------------------------------------------------------------------------------------

  /** Finds platform patients that might be the same person. Results are masked: enough to review, not to harvest. */
  async findDuplicates(
    input: {
      firstName: string;
      lastName: string;
      dateOfBirth: string;
      mobile?: string | undefined;
      identifiers?: IdentifierInput[] | undefined;
    },
    viewerOrganizationId: string | null,
  ): Promise<DuplicateMatch[]> {
    const normalized = (input.identifiers ?? []).map(normalizeIdentifier);
    const identifierHits = new Set<string>();
    for (const id of normalized) {
      const rows = await this.db
        .select({ patientId: patientIdentifiers.patientId })
        .from(patientIdentifiers)
        .where(
          and(
            eq(patientIdentifiers.type, id.type),
            eq(patientIdentifiers.issuer, id.issuer),
            eq(patientIdentifiers.valueNormalized, id.valueNormalized),
            isNull(patientIdentifiers.removedAt),
          ),
        );
      rows.forEach((r) => identifierHits.add(r.patientId));
    }

    const mobile = alias(patientContacts, "mobile_contact");
    const clauses: SQL[] = [eq(patients.dateOfBirth, input.dateOfBirth)];
    if (input.mobile)
      clauses.push(and(eq(mobile.value, input.mobile), isNotNull(mobile.verifiedAt)) as SQL);
    if (identifierHits.size) clauses.push(inArray(patients.id, [...identifierHits]));

    const candidates = await this.db
      .select({
        id: patients.id,
        code: patients.patientCode,
        firstName: patients.firstName,
        lastName: patients.lastName,
        dateOfBirth: patients.dateOfBirth,
        mobile: mobile.value,
        mobileVerifiedAt: mobile.verifiedAt,
      })
      .from(patients)
      .leftJoin(mobile, and(eq(mobile.patientId, patients.id), eq(mobile.kind, "mobile")))
      .where(and(ne(patients.status, "merged"), or(...clauses)))
      .limit(500);

    const associated = new Set<string>();
    if (viewerOrganizationId && candidates.length) {
      const rows = await this.db
        .select({ patientId: patientOrganizations.patientId })
        .from(patientOrganizations)
        .where(
          and(
            eq(patientOrganizations.organizationId, viewerOrganizationId),
            inArray(
              patientOrganizations.patientId,
              candidates.map((c) => c.id),
            ),
          ),
        );
      rows.forEach((r) => associated.add(r.patientId));
    }

    const matches: DuplicateMatch[] = [];
    for (const c of candidates) {
      const signals: MatchSignals = {
        identifier: identifierHits.has(c.id),
        mobile: Boolean(input.mobile && c.mobile === input.mobile && c.mobileVerifiedAt),
        dateOfBirth: c.dateOfBirth === input.dateOfBirth,
        name: namesSimilar(input, c),
      };
      const confidence = classifyMatch(signals);
      if (!confidence) continue;
      matches.push({
        patientId: c.id,
        patientCode: c.code,
        maskedName: maskName(c.firstName, c.lastName),
        birthYear: Number(c.dateOfBirth.slice(0, 4)),
        maskedMobile: c.mobile ? maskMobile(c.mobile) : null,
        confidence,
        reasons: reasonsFrom(signals),
        alreadyAssociated: associated.has(c.id),
      });
    }
    return matches.sort(
      (a, b) => Number(b.confidence === "high") - Number(a.confidence === "high"),
    );
  }

  async checkDuplicates(auth: AuthContext, meta: RequestMeta, input: DuplicateCheck) {
    requirePermission(auth, "patient:register", auth.activeOrganizationId);
    const matches = await this.findDuplicates(input, auth.activeOrganizationId);
    await logAudit(this.db, {
      auth,
      action: "patient.duplicate_check",
      meta,
      metadata: { matches: matches.length },
    });
    return { matches };
  }

  /**
   * Cross-organization lookup is deliberately narrow: an exact Patient ID, or an exact verified
   * mobile number together with the date of birth. There is no fuzzy search across the platform.
   */
  async lookup(
    auth: AuthContext,
    meta: RequestMeta,
    query: {
      code?: string | undefined;
      mobile?: string | undefined;
      dateOfBirth?: string | undefined;
    },
  ) {
    requirePermission(auth, "patient:search", auth.activeOrganizationId);
    const mobile = alias(patientContacts, "mobile_contact");
    const where = query.code
      ? eq(patients.patientCode, query.code.toUpperCase())
      : and(
          eq(mobile.value, query.mobile as string),
          isNotNull(mobile.verifiedAt),
          eq(patients.dateOfBirth, query.dateOfBirth as string),
        );

    const rows = await this.db
      .select({
        id: patients.id,
        code: patients.patientCode,
        firstName: patients.firstName,
        lastName: patients.lastName,
        dateOfBirth: patients.dateOfBirth,
        mobile: mobile.value,
      })
      .from(patients)
      .leftJoin(mobile, and(eq(mobile.patientId, patients.id), eq(mobile.kind, "mobile")))
      .where(and(ne(patients.status, "merged"), where))
      .limit(5);

    const associated = rows.length
      ? new Set(
          (
            await this.db
              .select({ patientId: patientOrganizations.patientId })
              .from(patientOrganizations)
              .where(
                and(
                  eq(patientOrganizations.organizationId, auth.activeOrganizationId),
                  inArray(
                    patientOrganizations.patientId,
                    rows.map((r) => r.id),
                  ),
                ),
              )
          ).map((r) => r.patientId),
        )
      : new Set<string>();

    await logAudit(this.db, {
      auth,
      action: "patient.lookup",
      outcome: rows.length ? "success" : "failure",
      meta,
      metadata: { by: query.code ? "code" : "mobile_dob", found: rows.length },
    });
    for (const r of rows) {
      await logPatientAccess(this.db, {
        patientId: r.id,
        auth,
        action: "patient.lookup",
        basis: null,
        meta,
      });
    }
    return {
      matches: rows.map((r): DuplicateMatch => ({
        patientId: r.id,
        patientCode: r.code,
        maskedName: maskName(r.firstName, r.lastName),
        birthYear: Number(r.dateOfBirth.slice(0, 4)),
        maskedMobile: r.mobile ? maskMobile(r.mobile) : null,
        confidence: "high",
        reasons: query.code ? ["identifier"] : ["mobile", "date_of_birth"],
        alreadyAssociated: associated.has(r.id),
      })),
    };
  }

  // ---------------------------------------------------------------------------------------
  // Registration
  // ---------------------------------------------------------------------------------------

  async requestStaffOtp(auth: AuthContext, mobile: string) {
    requirePermission(auth, "patient:register", auth.activeOrganizationId);
    return this.deps.otp.issue({
      purpose: "staff_registration",
      mobile,
      requestedByUserId: auth.userId,
      organizationId: auth.activeOrganizationId,
    });
  }

  async requestSelfRegistrationOtp(mobile: string) {
    return this.deps.otp.issue({ purpose: "self_registration", mobile });
  }

  async registerByStaff(
    auth: AuthContext,
    meta: RequestMeta,
    input: PatientRegistration,
  ): Promise<PatientDetail> {
    const orgId = auth.activeOrganizationId;
    requirePermission(auth, "patient:register", orgId);
    if (input.assignedPhysicianUserId)
      await this.assertProvider(orgId, input.assignedPhysicianUserId);

    const identifiers = (input.identifiers ?? []).map((i) => ({
      input: i,
      normalized: normalizeIdentifier(i),
    }));
    const matches = await this.findDuplicates(input, orgId);
    if (matches.length && !input.duplicateReview) {
      throw new AppError("conflict", "Possible duplicate patients were found", [
        {
          path: "duplicateReview",
          message: `${matches.length} possible match(es). Review them, link the existing patient, or confirm this is a different person.`,
        },
      ]);
    }
    if (input.mobileVerification) {
      await this.deps.otp.check({
        ...input.mobileVerification,
        purpose: "staff_registration",
        mobile: input.mobile,
      });
    }

    const now = new Date();
    const created = await this.db.transaction(async (tx) => {
      if (input.mobileVerification)
        await this.deps.otp.consume(tx, input.mobileVerification.challengeId);
      const record = await createPatientRecord(
        tx,
        { ...input, mobileVerifiedAt: input.mobileVerification ? now : null },
        { createdBy: auth.userId, now },
      );
      await recordConsent(tx, {
        patientId: record.id,
        purpose: "privacy_notice",
        noticeVersion: PRIVACY_NOTICE_VERSION,
        method: "staff_on_behalf",
        grantedByUserId: auth.userId,
      });
      await this.attachIdentifiers(tx, record.id, identifiers, auth.userId, "staff_on_behalf");
      const { mrn } = await associateOrganization(tx, {
        patientId: record.id,
        organizationId: orgId,
        method: "registration",
        actorId: auth.userId,
      });
      if (can(auth.subject, "patient:read_clinical", orgId)) {
        await startCareRelationship(tx, {
          patientId: record.id,
          organizationId: orgId,
          providerUserId: auth.userId,
          basis: "registration",
          actorId: auth.userId,
        });
      }
      if (input.assignedPhysicianUserId && input.assignedPhysicianUserId !== auth.userId) {
        await startCareRelationship(tx, {
          patientId: record.id,
          organizationId: orgId,
          providerUserId: input.assignedPhysicianUserId,
          basis: "registration",
          actorId: auth.userId,
        });
      }
      return { ...record, mrn };
    });

    await logPatientAccess(this.db, {
      patientId: created.id,
      auth,
      action: "patient.register",
      basis: "org_association",
      meta,
      metadata: {
        duplicatesReviewed: matches.length,
        mobileVerified: Boolean(input.mobileVerification),
      },
    });
    if (input.duplicateReview && matches.length) {
      await logAudit(this.db, {
        auth,
        action: "patient.duplicate_override",
        meta,
        metadata: {
          matches: matches.length,
          reason: input.duplicateReview.reason,
          patientId: created.id,
        },
      });
    }
    if (input.mobileVerification)
      await this.notifyRegistered(input.mobile, created.patientCode, created.mrn, orgId);
    return this.detailFor(auth, meta, created.id, "patient.view", false);
  }

  async selfRegister(
    meta: RequestMeta,
    input: SelfRegistration,
  ): Promise<{ session: Session; refreshToken: string }> {
    await this.deps.otp.check({
      challengeId: input.challengeId,
      code: input.code,
      purpose: "self_registration",
      mobile: input.mobile,
    });

    const matches = await this.findDuplicates(input, null);
    if (matches.some((m) => m.confidence === "high")) {
      // Do not reveal which record matched. A clinic can link the existing record after verifying identity.
      throw new AppError(
        "conflict",
        "We could not complete registration online. Please contact your clinic or support.",
      );
    }
    if (matches.length && !input.duplicateReview) {
      throw new AppError("conflict", "A record that may be yours already exists", [
        {
          path: "duplicateReview",
          message: "If you are a different person, confirm that and continue.",
        },
      ]);
    }

    const [platform] = await this.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.type, "platform"))
      .limit(1);
    if (!platform) throw new Error("Platform organization is missing; run migrations");

    const passwordHash = await hashPassword(input.password);
    const now = new Date();
    try {
      await this.db.transaction(async (tx) => {
        await this.deps.otp.consume(tx, input.challengeId);
        const [user] = await tx
          .insert(users)
          .values({
            email: normalizeEmail(input.email),
            passwordHash,
            fullName: buildFullName(input.firstName, input.middleName, input.lastName),
            locale: "en",
          })
          .returning({ id: users.id });
        if (!user) throw new Error("Failed to create user");
        await tx
          .insert(memberships)
          .values({ userId: user.id, organizationId: platform.id, role: "patient" });
        const record = await createPatientRecord(
          tx,
          { ...input, mobileVerifiedAt: now },
          { createdBy: user.id, userId: user.id, now },
        );
        await recordConsent(tx, {
          patientId: record.id,
          purpose: "privacy_notice",
          noticeVersion: input.noticeVersion,
          method: "self",
          grantedByUserId: user.id,
        });
        await logPatientAccess(tx, {
          patientId: record.id,
          auth: null,
          action: "patient.self_register",
          basis: "self",
          meta,
          metadata: { duplicatesReviewed: matches.length },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("conflict", CONFLICT_GENERIC);
      throw error;
    }
    return this.deps.auth.login(
      { email: input.email, password: input.password, portal: "patient" },
      meta,
    );
  }

  private async attachIdentifiers(
    tx: Db,
    patientId: string,
    items: { input: IdentifierInput; normalized: NormalizedIdentifier }[],
    actorId: string,
    method: "self" | "representative" | "staff_on_behalf",
  ) {
    for (const { input, normalized } of items) {
      let consentId: string | undefined;
      if (normalized.type.startsWith("abha_")) {
        consentId = await recordConsent(tx, {
          patientId,
          purpose: "abha_linking",
          method,
          grantedByUserId: actorId,
          noticeVersion: PRIVACY_NOTICE_VERSION,
        });
      }
      void input;
      await addIdentifiers(tx, patientId, [{ normalized, consentId }], actorId);
    }
  }

  private async notifyRegistered(
    mobile: string,
    patientCode: string,
    mrn: string,
    organizationId: string,
  ) {
    try {
      const [org] = await this.db
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, organizationId));
      await this.deps.sms.send(
        mobile,
        `You are registered at ${org?.name ?? "your provider"}. Patient ID ${patientCode}, record number ${mrn}.`,
      );
    } catch (error) {
      // Registration must not fail because a text message could not be sent.
      this.deps.log.warn({ err: error }, "registration SMS failed");
    }
  }

  private async assertProvider(organizationId: string, userId: string) {
    const rows = await this.db
      .select({ role: memberships.role })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, userId),
          eq(users.status, "active"),
        ),
      );
    const isProvider = rows.some((r) => r.role === "physician");
    if (!isProvider) {
      throw new AppError(
        "validation_failed",
        "The selected provider is not a physician in this organization",
        [{ path: "assignedPhysicianUserId", message: "Choose a physician from this organization" }],
      );
    }
  }

  // ---------------------------------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------------------------------

  async detailFor(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    action: string,
    log = true,
  ): Promise<PatientDetail> {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action,
      log,
    });
    return buildPatientDetail(this.db, patient.id, access, auth);
  }

  async mine(auth: AuthContext, meta: RequestMeta): Promise<PatientDetail> {
    const [own] = await this.db
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.userId, auth.userId))
      .limit(1);
    if (!own) throw new AppError("not_found", "No patient record is linked to this account");
    return this.detailFor(auth, meta, own.id, "patient.view");
  }

  async list(auth: AuthContext, meta: RequestMeta, rawQuery: PatientListQuery) {
    const query = PatientListQuerySchema.parse(rawQuery);
    const allowedOrgs = auth.memberships
      .filter((m) => can(auth.subject, "patient:read", m.organizationId))
      .map((m) => m.organizationId);
    const orgId = query.organizationId ?? auth.activeOrganizationId;
    if (!allowedOrgs.includes(orgId)) throw forbidden();

    const mobile = alias(patientContacts, "mobile_contact");
    const conditions: (SQL | undefined)[] = [
      eq(patientOrganizations.organizationId, orgId),
      query.status ? eq(patients.status, query.status) : ne(patients.status, "merged"),
      query.gender ? eq(patients.gender, query.gender) : undefined,
      query.registeredFrom
        ? gte(patientOrganizations.registeredAt, new Date(`${query.registeredFrom}T00:00:00Z`))
        : undefined,
      query.registeredTo
        ? lt(
            patientOrganizations.registeredAt,
            new Date(new Date(`${query.registeredTo}T00:00:00Z`).getTime() + 86_400_000),
          )
        : undefined,
    ];

    // Providers see their own patients; registration staff see the organization's patients (demographics only).
    if (can(auth.subject, "patient:read_clinical", orgId)) {
      conditions.push(
        exists(
          this.db
            .select({ one: sql`1` })
            .from(patientCareRelationships)
            .where(
              and(
                eq(patientCareRelationships.patientId, patients.id),
                eq(patientCareRelationships.organizationId, orgId),
                eq(patientCareRelationships.providerUserId, auth.userId),
                isNull(patientCareRelationships.endedAt),
              ),
            ),
        ),
      );
    }

    if (query.q) {
      const q = query.q.trim();
      const like = `%${escapeLike(q)}%`;
      const asMobile = q.replace(/[\s\-().]/g, "");
      conditions.push(
        or(
          ilike(patients.patientCode, `${escapeLike(q)}%`),
          ilike(patientOrganizations.mrn, `${escapeLike(q)}%`),
          ilike(patients.fullName, like),
          /^\+[1-9]\d{7,14}$/.test(asMobile)
            ? and(eq(mobile.value, asMobile), isNotNull(mobile.verifiedAt))
            : undefined,
        ),
      );
    }
    const where = and(...conditions);

    const direction = query.direction === "asc" ? asc : desc;
    const sortColumn = {
      name: patients.fullName,
      registeredAt: patientOrganizations.registeredAt,
      patientCode: patients.patientCode,
      // Younger means a later date of birth, so the direction flips.
      age: patients.dateOfBirth,
    }[query.sort];
    const orderDirection =
      query.sort === "age" ? (query.direction === "asc" ? desc : asc) : direction;

    const base = this.db
      .select({
        id: patients.id,
        patientCode: patients.patientCode,
        fullName: patients.fullName,
        dateOfBirth: patients.dateOfBirth,
        gender: patients.gender,
        status: patients.status,
        mobile: mobile.value,
        mobileVerifiedAt: mobile.verifiedAt,
        organizationId: organizations.id,
        organizationName: organizations.name,
        mrn: patientOrganizations.mrn,
        registeredAt: patientOrganizations.registeredAt,
        lastVisitAt: patientOrganizations.lastVisitAt,
      })
      .from(patientOrganizations)
      .innerJoin(patients, eq(patients.id, patientOrganizations.patientId))
      .innerJoin(organizations, eq(organizations.id, patientOrganizations.organizationId))
      .leftJoin(mobile, and(eq(mobile.patientId, patients.id), eq(mobile.kind, "mobile")))
      .where(where);

    const [rows, [totalRow]] = await Promise.all([
      base
        .orderBy(orderDirection(sortColumn), asc(patients.patientCode))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(patientOrganizations)
        .innerJoin(patients, eq(patients.id, patientOrganizations.patientId))
        .leftJoin(mobile, and(eq(mobile.patientId, patients.id), eq(mobile.kind, "mobile")))
        .where(where),
    ]);

    await logAudit(this.db, {
      auth,
      action: "patient.list",
      meta,
      metadata: { returned: rows.length, searched: Boolean(query.q) },
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        patientCode: r.patientCode,
        fullName: r.fullName,
        age: computeAge(r.dateOfBirth),
        gender: r.gender,
        mobile: r.mobile,
        mobileVerified: Boolean(r.mobileVerifiedAt),
        organizationId: r.organizationId,
        organizationName: r.organizationName,
        mrn: r.mrn,
        registeredAt: r.registeredAt.toISOString(),
        lastVisitAt: r.lastVisitAt?.toISOString() ?? null,
        status: r.status,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: totalRow?.total ?? 0,
    };
  }

  // ---------------------------------------------------------------------------------------
  // Editing
  // ---------------------------------------------------------------------------------------

  async update(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    input: PatientUpdate,
  ): Promise<PatientDetail> {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "patient.update",
      need: "edit",
      log: false,
    });
    const { expectedUpdatedAt, ...changes } = input;
    const changed = Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
    const notAllowed = changed.filter((field) => !access.editableFields.includes(field));
    if (notAllowed.length) {
      throw new AppError(
        "forbidden",
        "Some fields cannot be changed with your access",
        notAllowed.map((path) => ({
          path,
          message:
            "Not editable for your role. Ask the clinic to update it after verifying identity.",
        })),
      );
    }

    const now = new Date();
    await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(patients)
        .where(eq(patients.id, patient.id))
        .for("update");
      if (!current) throw new AppError("not_found", "Patient not found");
      if (current.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
        throw new AppError(
          "conflict",
          "This record was changed by someone else. Reload it and try again.",
        );
      }

      const first = changes.firstName ?? current.firstName;
      const last = changes.lastName ?? current.lastName;
      const middle = changes.middleName === undefined ? current.middleName : changes.middleName;
      await tx
        .update(patients)
        .set({
          firstName: first,
          lastName: last,
          middleName: middle,
          fullName: buildFullName(first, middle, last),
          dateOfBirth: changes.dateOfBirth ?? current.dateOfBirth,
          gender: changes.gender ?? current.gender,
          bloodGroup: changes.bloodGroup === undefined ? current.bloodGroup : changes.bloodGroup,
          preferredLanguage: changes.preferredLanguage ?? current.preferredLanguage,
          updatedBy: auth.userId,
          updatedAt: now,
        })
        .where(eq(patients.id, patient.id));

      const setContact = async (
        kind: "alternate_mobile" | "email",
        value: string | null | undefined,
      ) => {
        if (value === undefined) return;
        await tx
          .delete(patientContacts)
          .where(and(eq(patientContacts.patientId, patient.id), eq(patientContacts.kind, kind)));
        if (value !== null) {
          await tx.insert(patientContacts).values({
            patientId: patient.id,
            kind,
            value: kind === "email" ? value.toLowerCase() : value,
          });
        }
      };
      await setContact("alternate_mobile", changes.alternateMobile);
      await setContact("email", changes.email);

      if (changes.address) {
        await tx
          .insert(patientAddresses)
          .values({ ...changes.address, patientId: patient.id, kind: "home" })
          .onConflictDoUpdate({
            target: [patientAddresses.patientId, patientAddresses.kind],
            set: { ...changes.address, line2: changes.address.line2 ?? null, updatedAt: now },
          });
      }
      if (changes.emergencyContact !== undefined) {
        await tx
          .delete(patientEmergencyContacts)
          .where(eq(patientEmergencyContacts.patientId, patient.id));
        if (changes.emergencyContact) {
          await tx
            .insert(patientEmergencyContacts)
            .values({ ...changes.emergencyContact, patientId: patient.id });
        }
      }
    });

    // Field names only: values never enter the audit trail.
    await logPatientAccess(this.db, {
      patientId: patient.id,
      auth,
      action: "patient.update",
      basis: access.basis,
      meta,
      metadata: { fields: changed.join(",") },
    });
    return this.detailFor(auth, meta, patient.id, "patient.view", false);
  }

  async addIdentifier(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    input: IdentifierInput,
  ): Promise<PatientDetail> {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "patient.identifier_add",
      need: "edit",
    });
    const normalized = normalizeIdentifier(input);
    await this.db.transaction((tx) =>
      this.attachIdentifiers(
        tx,
        patient.id,
        [{ input, normalized }],
        auth.userId,
        access.level === "self"
          ? access.basis === "self"
            ? "self"
            : "representative"
          : "staff_on_behalf",
      ),
    );
    return this.detailFor(auth, meta, patient.id, "patient.view", false);
  }

  async removeIdentifier(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    identifierId: string,
  ): Promise<PatientDetail> {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "patient.identifier_remove",
      need: "edit",
    });
    const rows = await this.db
      .update(patientIdentifiers)
      .set({ removedAt: new Date(), removedBy: auth.userId })
      .where(
        and(
          eq(patientIdentifiers.id, identifierId),
          eq(patientIdentifiers.patientId, patient.id),
          isNull(patientIdentifiers.removedAt),
        ),
      )
      .returning({ id: patientIdentifiers.id });
    if (!rows.length) throw new AppError("not_found", "Identifier not found");
    return this.detailFor(auth, meta, patient.id, "patient.view", false);
  }

  // ---------------------------------------------------------------------------------------
  // Linking an existing patient to an organization
  // ---------------------------------------------------------------------------------------

  async requestLinkOtp(auth: AuthContext, meta: RequestMeta, patientId: string) {
    requirePermission(auth, "patient:link", auth.activeOrganizationId);
    const [row] = await this.db
      .select({ id: patients.id, mobile: patientContacts.value })
      .from(patients)
      .leftJoin(
        patientContacts,
        and(eq(patientContacts.patientId, patients.id), eq(patientContacts.kind, "mobile")),
      )
      .where(and(eq(patients.id, patientId), eq(patients.status, "active")));
    if (!row?.mobile) throw new AppError("not_found", "Patient not found");

    const challenge = await this.deps.otp.issue({
      purpose: "patient_link",
      mobile: row.mobile,
      patientId: row.id,
      requestedByUserId: auth.userId,
      organizationId: auth.activeOrganizationId,
    });
    await logPatientAccess(this.db, {
      patientId: row.id,
      auth,
      action: "patient.link_otp_requested",
      basis: null,
      meta,
    });
    return { ...challenge, maskedMobile: maskMobile(row.mobile) };
  }

  async link(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    input: LinkInput,
  ): Promise<PatientDetail> {
    const orgId = auth.activeOrganizationId;
    requirePermission(auth, "patient:link", orgId);
    const [target] = await this.db
      .select({ id: patients.id, mobile: patientContacts.value })
      .from(patients)
      .leftJoin(
        patientContacts,
        and(eq(patientContacts.patientId, patients.id), eq(patientContacts.kind, "mobile")),
      )
      .where(and(eq(patients.id, patientId), eq(patients.status, "active")));
    if (!target) throw new AppError("not_found", "Patient not found");
    if (input.assignedPhysicianUserId)
      await this.assertProvider(orgId, input.assignedPhysicianUserId);

    const verification = input.verification;
    if (verification.method === "otp") {
      await this.deps.otp.check({
        challengeId: verification.challengeId,
        code: verification.code,
        purpose: "patient_link",
        mobile: target.mobile ?? "",
        patientId: target.id,
      });
    }
    const verified = verification.method === "otp";

    await this.db.transaction(async (tx) => {
      if (verification.method === "otp") await this.deps.otp.consume(tx, verification.challengeId);
      await associateOrganization(tx, {
        patientId: target.id,
        organizationId: orgId,
        method: verified ? "otp" : "document_attested",
        actorId: auth.userId,
      });
      // Clinical relationships need proof from the patient themselves. A staff-attested ID check is not enough.
      if (verified) {
        if (can(auth.subject, "patient:read_clinical", orgId)) {
          await startCareRelationship(tx, {
            patientId: target.id,
            organizationId: orgId,
            providerUserId: auth.userId,
            basis: "verified_link",
            actorId: auth.userId,
          });
        }
        if (input.assignedPhysicianUserId && input.assignedPhysicianUserId !== auth.userId) {
          await startCareRelationship(tx, {
            patientId: target.id,
            organizationId: orgId,
            providerUserId: input.assignedPhysicianUserId,
            basis: "verified_link",
            actorId: auth.userId,
          });
        }
      }
    });
    await logPatientAccess(this.db, {
      patientId: target.id,
      auth,
      action: "patient.link",
      basis: null,
      meta,
      metadata: {
        method: verification.method,
        ...(verification.method === "document" ? { documentType: verification.documentType } : {}),
      },
    });
    return this.detailFor(auth, meta, target.id, "patient.view", false);
  }

  // ---------------------------------------------------------------------------------------
  // Break-glass emergency access
  // ---------------------------------------------------------------------------------------

  async breakGlass(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    input: { justification: string; password?: string | undefined },
  ): Promise<PatientDetail> {
    const orgId = auth.activeOrganizationId;
    requirePermission(auth, "patient:break_glass", orgId);
    const [target] = await this.db
      .select({ id: patients.id })
      .from(patients)
      .where(and(eq(patients.id, patientId), eq(patients.status, "active")));
    if (!target) throw new AppError("not_found", "Patient not found");

    // A second request soon after the first is an extension, and extensions need the password again.
    const since = new Date(Date.now() - BREAK_GLASS_REAUTH_WINDOW_HOURS * 3_600_000);
    const [previous] = await this.db
      .select({ id: patientConsents.id })
      .from(patientConsents)
      .where(
        and(
          eq(patientConsents.patientId, target.id),
          eq(patientConsents.purpose, "break_glass"),
          eq(patientConsents.granteeUserId, auth.userId),
          gt(patientConsents.grantedAt, since),
        ),
      )
      .limit(1);
    if (previous) {
      const confirmed = input.password
        ? await this.deps.auth.confirmPassword(auth.userId, input.password)
        : false;
      if (!confirmed) {
        await logPatientAccess(this.db, {
          patientId: target.id,
          auth,
          action: "patient.break_glass_reauth_failed",
          basis: "break_glass",
          outcome: "denied",
          alert: true,
          meta,
        });
        throw new AppError("forbidden", "Confirm your password to extend emergency access");
      }
    }

    const expiresAt = new Date(Date.now() + BREAK_GLASS_MINUTES * 60_000);
    await recordConsent(this.db, {
      patientId: target.id,
      purpose: "break_glass",
      granteeOrganizationId: orgId,
      granteeUserId: auth.userId,
      scope: ["demographics", "clinical", "documents"],
      justification: input.justification,
      method: "staff_on_behalf",
      grantedByUserId: auth.userId,
      expiresAt,
    });
    // The alert flag surfaces this entry in the platform audit view and in the patient's own history.
    await logPatientAccess(this.db, {
      patientId: target.id,
      auth,
      action: previous ? "patient.break_glass_extended" : "patient.break_glass",
      basis: "break_glass",
      alert: true,
      meta,
      metadata: { expiresAt: expiresAt.toISOString(), minutes: BREAK_GLASS_MINUTES },
    });
    return this.detailFor(auth, meta, target.id, "patient.view");
  }
  // ---------------------------------------------------------------------------------------
  // Clinical profile (optional, self-reported or clinician-entered; no diagnoses live here)
  // ---------------------------------------------------------------------------------------

  async getClinicalProfile(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
  ): Promise<ClinicalProfile> {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "clinical_profile.view",
      need: "clinical",
    });
    return this.readProfile(patient.id);
  }

  async updateClinicalProfile(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    input: Omit<ClinicalProfile, "updatedAt" | "updatedByName"> & {
      expectedUpdatedAt: string | null;
    },
  ): Promise<ClinicalProfile> {
    const { patient, access } = await requireAccess(this.db, auth, patientId, meta, {
      action: "clinical_profile.update",
      need: "clinical_write",
    });
    const { expectedUpdatedAt, ...fields } = input;
    await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(patientClinicalProfiles)
        .where(eq(patientClinicalProfiles.patientId, patient.id))
        .for("update");
      const currentStamp = current?.updatedAt.getTime() ?? null;
      const expectedStamp = expectedUpdatedAt ? new Date(expectedUpdatedAt).getTime() : null;
      if (currentStamp !== expectedStamp) {
        throw new AppError(
          "conflict",
          "The profile was changed by someone else. Reload it and try again.",
        );
      }
      const values = {
        ...fields,
        updatedBy: auth.userId,
        updatedByOrganizationId: access.level === "self" ? null : auth.activeOrganizationId,
        updatedAt: new Date(),
      };
      if (current)
        await tx
          .update(patientClinicalProfiles)
          .set(values)
          .where(eq(patientClinicalProfiles.patientId, patient.id));
      else await tx.insert(patientClinicalProfiles).values({ patientId: patient.id, ...values });
    });
    return this.readProfile(patient.id);
  }

  private async readProfile(patientId: string): Promise<ClinicalProfile> {
    const [row] = await this.db
      .select({ profile: patientClinicalProfiles, updatedByName: users.fullName })
      .from(patientClinicalProfiles)
      .leftJoin(users, eq(users.id, patientClinicalProfiles.updatedBy))
      .where(eq(patientClinicalProfiles.patientId, patientId));
    if (!row) {
      return {
        allergies: [],
        conditions: [],
        chronicDiseases: [],
        currentMedications: [],
        previousSurgeries: [],
        familyHistory: [],
        smokingStatus: null,
        alcoholUse: null,
        accessibilityNeeds: null,
        pregnancyStatus: null,
        updatedAt: null,
        updatedByName: null,
      };
    }
    const p = row.profile;
    return {
      allergies: p.allergies,
      conditions: p.conditions,
      chronicDiseases: p.chronicDiseases,
      currentMedications: p.currentMedications,
      previousSurgeries: p.previousSurgeries,
      familyHistory: p.familyHistory,
      smokingStatus: p.smokingStatus as ClinicalProfile["smokingStatus"],
      alcoholUse: p.alcoholUse as ClinicalProfile["alcoholUse"],
      accessibilityNeeds: p.accessibilityNeeds,
      pregnancyStatus: p.pregnancyStatus as ClinicalProfile["pregnancyStatus"],
      updatedAt: p.updatedAt.toISOString(),
      updatedByName: row.updatedByName,
    };
  }

  // ---------------------------------------------------------------------------------------
  // Care relationships and directories
  // ---------------------------------------------------------------------------------------

  async listCareRelationships(auth: AuthContext, meta: RequestMeta, patientId: string) {
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "care_relationship.list",
      log: false,
    });
    const rows = await this.db
      .select({ rel: patientCareRelationships, providerName: users.fullName })
      .from(patientCareRelationships)
      .innerJoin(users, eq(users.id, patientCareRelationships.providerUserId))
      .where(
        and(
          eq(patientCareRelationships.patientId, patient.id),
          eq(patientCareRelationships.organizationId, auth.activeOrganizationId),
          isNull(patientCareRelationships.endedAt),
        ),
      )
      .orderBy(asc(users.fullName));
    return { items: rows.map((r) => this.mapRelationship(r.rel, r.providerName)) };
  }

  async assignProvider(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    providerUserId: string,
  ) {
    const orgId = auth.activeOrganizationId;
    requirePermission(auth, "patient:assign_provider", orgId);
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "care_relationship.assign",
      log: false,
    });
    await this.assertProvider(orgId, providerUserId);
    const rel = await this.db.transaction((tx) =>
      startCareRelationship(tx, {
        patientId: patient.id,
        organizationId: orgId,
        providerUserId,
        basis: "assigned",
        actorId: auth.userId,
      }),
    );
    await logPatientAccess(this.db, {
      patientId: patient.id,
      auth,
      action: "care_relationship.assign",
      basis: "org_association",
      meta,
    });
    const [provider] = await this.db
      .select({ name: users.fullName })
      .from(users)
      .where(eq(users.id, providerUserId));
    return this.mapRelationship(rel, provider?.name ?? "");
  }

  async endCareRelationship(
    auth: AuthContext,
    meta: RequestMeta,
    patientId: string,
    relationshipId: string,
  ) {
    const orgId = auth.activeOrganizationId;
    const { patient } = await requireAccess(this.db, auth, patientId, meta, {
      action: "care_relationship.end",
      log: false,
    });
    const [rel] = await this.db
      .select()
      .from(patientCareRelationships)
      .where(
        and(
          eq(patientCareRelationships.id, relationshipId),
          eq(patientCareRelationships.patientId, patient.id),
          eq(patientCareRelationships.organizationId, orgId),
          isNull(patientCareRelationships.endedAt),
        ),
      );
    if (!rel) throw new AppError("not_found", "Care relationship not found");
    if (rel.providerUserId !== auth.userId)
      requirePermission(auth, "patient:assign_provider", orgId);
    const [ended] = await this.db
      .update(patientCareRelationships)
      .set({ endedAt: new Date() })
      .where(eq(patientCareRelationships.id, rel.id))
      .returning();
    await logPatientAccess(this.db, {
      patientId: patient.id,
      auth,
      action: "care_relationship.end",
      basis: null,
      meta,
    });
    const [provider] = await this.db
      .select({ name: users.fullName })
      .from(users)
      .where(eq(users.id, rel.providerUserId));
    return this.mapRelationship(ended ?? rel, provider?.name ?? "");
  }

  private mapRelationship(rel: typeof patientCareRelationships.$inferSelect, providerName: string) {
    return {
      id: rel.id,
      organizationId: rel.organizationId,
      providerUserId: rel.providerUserId,
      providerName,
      basis: rel.basis,
      startedAt: rel.startedAt.toISOString(),
      endedAt: rel.endedAt?.toISOString() ?? null,
    };
  }

  async listProviders(auth: AuthContext, organizationId: string) {
    requirePermission(auth, "patient:register", organizationId);
    const rows = await this.db
      .select({ userId: users.id, fullName: users.fullName })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.role, "physician"),
          eq(users.status, "active"),
        ),
      )
      .orderBy(asc(users.fullName));
    return { items: rows };
  }

  async directory(query: { q?: string | undefined }) {
    const rows = await this.db
      .select({ id: organizations.id, name: organizations.name, type: organizations.type })
      .from(organizations)
      .where(
        and(
          eq(organizations.status, "active"),
          inArray(organizations.type, ["clinic", "laboratory", "pharmacy"]),
          query.q ? ilike(organizations.name, `%${escapeLike(query.q)}%`) : undefined,
        ),
      )
      .orderBy(asc(organizations.name))
      .limit(50);
    return { items: rows };
  }
}
