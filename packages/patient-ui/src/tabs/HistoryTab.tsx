import { apiRoutes, type ClinicalProfile } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { useAuth } from "@carebridge/portal-kit";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DescriptionList,
  EmptyState,
  Select,
  Spinner,
  TagListField,
  Textarea,
} from "@carebridge/ui";
import { useState } from "react";
import { errorMessageKey } from "../errors";
import { useLoad } from "../hooks";
import type { PatientTabProps } from "../PatientDetailPage";

type Draft = Omit<ClinicalProfile, "updatedAt" | "updatedByName">;
const LISTS = [
  "allergies",
  "conditions",
  "chronicDiseases",
  "currentMedications",
  "previousSurgeries",
  "familyHistory",
] as const;

/** Optional history, either reported by the patient or entered by their clinician. Collected only when needed. */
export function HistoryTab({ patient }: PatientTabProps) {
  const { t, formatDate } = useI18n();
  const { api } = useAuth();
  const allowed = patient.access.canViewClinical;
  const { state, reload } = useLoad(
    () =>
      allowed
        ? api.call(apiRoutes.getClinicalProfile, { params: { patientId: patient.id } })
        : Promise.resolve(null),
    [api, patient.id, allowed],
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!allowed) {
    return (
      <Card>
        <EmptyState icon="shield" title={t("restricted.title")}>
          {t("restricted.body")}
        </EmptyState>
      </Card>
    );
  }
  if (state.status === "loading") return <Spinner label={t("common.loading")} />;
  if (state.status === "error" || !state.data) {
    return (
      <Alert tone="danger" role="alert">
        {t(errorMessageKey(state.status === "error" ? state.error : null))}
      </Alert>
    );
  }
  const profile = state.data;

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.updateClinicalProfile, {
        params: { patientId: patient.id },
        body: { ...draft, expectedUpdatedAt: profile.updatedAt },
      });
      setDraft(null);
      reload();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  if (draft) {
    return (
      <Card>
        <CardHeader>{t("tab.history")}</CardHeader>
        <CardBody>
          <div className="cb-stack">
            {error ? (
              <Alert tone="danger" role="alert">
                {error}
              </Alert>
            ) : null}
            <Alert tone="info">{t("history.collectOnlyNeeded")}</Alert>
            {LISTS.map((key) => (
              <TagListField
                key={key}
                label={t(`history.${key}`)}
                values={draft[key]}
                onChange={(values) => setDraft({ ...draft, [key]: values })}
                addLabel={t("common.add")}
                removeLabel={(v) => t("common.removeNamed", { name: v })}
              />
            ))}
            <div className="cb-form-grid">
              <Select
                label={t("history.smoking")}
                value={draft.smokingStatus ?? ""}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    smokingStatus: (e.target.value || null) as Draft["smokingStatus"],
                  })
                }
              >
                <option value="">{t("form.notSpecified")}</option>
                {(["never", "former", "current", "unknown"] as const).map((v) => (
                  <option key={v} value={v}>
                    {t(`history.smoking.${v}`)}
                  </option>
                ))}
              </Select>
              <Select
                label={t("history.alcohol")}
                value={draft.alcoholUse ?? ""}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    alcoholUse: (e.target.value || null) as Draft["alcoholUse"],
                  })
                }
              >
                <option value="">{t("form.notSpecified")}</option>
                {(["none", "occasional", "regular", "unknown"] as const).map((v) => (
                  <option key={v} value={v}>
                    {t(`history.alcohol.${v}`)}
                  </option>
                ))}
              </Select>
              <Select
                label={t("history.pregnancy")}
                value={draft.pregnancyStatus ?? ""}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    pregnancyStatus: (e.target.value || null) as Draft["pregnancyStatus"],
                  })
                }
              >
                <option value="">{t("form.notSpecified")}</option>
                {(["not_applicable", "not_pregnant", "pregnant", "unknown"] as const).map((v) => (
                  <option key={v} value={v}>
                    {t(`history.pregnancy.${v}`)}
                  </option>
                ))}
              </Select>
            </div>
            <Textarea
              label={t("history.accessibility")}
              value={draft.accessibilityNeeds ?? ""}
              maxLength={500}
              onChange={(e) => setDraft({ ...draft, accessibilityNeeds: e.target.value || null })}
            />
            <div className="cb-actions">
              <Button loading={busy} onClick={() => void save()}>
                {t("common.save")}
              </Button>
              <Button variant="secondary" onClick={() => setDraft(null)}>
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>
    );
  }

  const list = (values: string[]) =>
    values.length ? (
      <span className="cb-inline">
        {values.map((v) => (
          <Badge key={v} tone="info">
            {v}
          </Badge>
        ))}
      </span>
    ) : null;

  return (
    <Card>
      <CardHeader>{t("tab.history")}</CardHeader>
      <CardBody>
        <p className="cb-muted">
          {profile.updatedAt
            ? t("history.updated", {
                date: formatDate(profile.updatedAt),
                name: profile.updatedByName ?? "",
              })
            : t("history.empty")}
        </p>
        <DescriptionList
          items={[
            ...LISTS.map((key) => ({ label: t(`history.${key}`), value: list(profile[key]) })),
            {
              label: t("history.smoking"),
              value: profile.smokingStatus ? t(`history.smoking.${profile.smokingStatus}`) : null,
            },
            {
              label: t("history.alcohol"),
              value: profile.alcoholUse ? t(`history.alcohol.${profile.alcoholUse}`) : null,
            },
            {
              label: t("history.pregnancy"),
              value: profile.pregnancyStatus
                ? t(`history.pregnancy.${profile.pregnancyStatus}`)
                : null,
            },
            { label: t("history.accessibility"), value: profile.accessibilityNeeds },
          ]}
        />
        {patient.access.canWriteClinical ? (
          <div className="cb-actions" style={{ marginBlockStart: "1rem" }}>
            <Button
              onClick={() => {
                const { updatedAt: _a, updatedByName: _b, ...rest } = profile;
                void _a;
                void _b;
                setDraft(rest);
              }}
            >
              {t("history.edit")}
            </Button>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
