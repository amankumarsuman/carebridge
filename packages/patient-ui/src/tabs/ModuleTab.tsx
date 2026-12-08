import { useI18n } from "@carebridge/i18n/react";
import { Card, EmptyState } from "@carebridge/ui";
import type { IconName } from "@carebridge/ui";
import type { PatientTabProps } from "../PatientDetailPage";

const ICONS = {
  appointments: "calendar",
  consultations: "file",
  diagnoses: "clipboard",
  prescriptions: "pill",
  labs: "flask",
} as const satisfies Record<string, IconName>;

/** Placeholder for modules that are not built yet. It never shows invented clinical data. */
export function ModuleTab({
  patient,
  module,
  clinical,
}: PatientTabProps & { module: keyof typeof ICONS; clinical: boolean }) {
  const { t } = useI18n();
  if (clinical && !patient.access.canViewClinical) {
    return (
      <Card>
        <EmptyState icon="shield" title={t("restricted.title")}>
          {t("restricted.body")}
        </EmptyState>
      </Card>
    );
  }
  return (
    <Card>
      <EmptyState
        icon={ICONS[module]}
        title={t("module.empty.title", { module: t(`tab.${module}`) })}
      >
        {t("module.empty.body")}
      </EmptyState>
    </Card>
  );
}
