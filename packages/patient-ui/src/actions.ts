import type { MessageKey } from "@carebridge/i18n";

/** Audit action codes with a plain-language label. Unknown codes are shown as-is rather than hidden. */
export const ACTION_LABELS: Record<string, MessageKey> = {
  "patient.view": "action.patient.view",
  "patient.update": "action.patient.update",
  "patient.register": "action.patient.register",
  "patient.self_register": "action.patient.register",
  "patient.link": "action.patient.link",
  "patient.break_glass": "action.patient.break_glass",
  "patient.lookup": "action.patient.lookup",
  "patient.status_change": "action.patient.status_change",
  "patient.merge_survivor": "action.patient.merge",
  "patient.merged_away": "action.patient.merge",
  "clinical_profile.view": "action.clinical_profile.view",
  "clinical_profile.update": "action.clinical_profile.update",
  "document.list": "action.document.list",
  "document.upload": "action.document.upload",
  "document.download": "action.document.download",
  "document.remove": "action.document.remove",
  "consent.grant": "action.consent.grant",
  "consent.revoke": "action.consent.revoke",
};
