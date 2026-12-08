import type { AuthorizationSubject, Membership, Portal } from "@carebridge/contracts";
import type { AppConfig } from "./config";
import type { AppDatabase } from "./db/client";
import type { AuthService } from "./modules/auth/auth.service";
import type { PlatformPatientService } from "./modules/patients/platform.service";
import type { PatientService } from "./modules/patients/patients.service";
import type {
  ConsentService,
  DocumentService,
  FamilyService,
} from "./modules/patients/sharing.service";

export interface AuthContext {
  userId: string;
  sessionId: string;
  portal: Portal;
  activeOrganizationId: string;
  /** Memberships valid for the portal the token was issued for. */
  memberships: Membership[];
  subject: AuthorizationSubject;
}

export interface PatientModule {
  patients: PatientService;
  consents: ConsentService;
  family: FamilyService;
  documents: DocumentService;
  platform: PlatformPatientService;
}

export interface AppDeps {
  config: AppConfig;
  db: AppDatabase;
  auth: AuthService;
  patientModule: PatientModule;
}

declare module "fastify" {
  interface FastifyInstance {
    deps: AppDeps;
  }
}
