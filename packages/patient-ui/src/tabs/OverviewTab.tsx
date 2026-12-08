import { apiRoutes } from "@carebridge/contracts";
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
  Select,
} from "@carebridge/ui";
import { useState } from "react";
import { errorMessageKey } from "../errors";
import { useLoad } from "../hooks";
import type { PatientTabProps } from "../PatientDetailPage";

export function OverviewTab({ patient }: PatientTabProps) {
  const { t, formatDate } = useI18n();
  const { api, can, session } = useAuth();
  const staff = patient.access.level !== "self";
  const [physician, setPhysician] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const team = useLoad(
    () =>
      staff
        ? api.call(apiRoutes.listCareRelationships, { params: { patientId: patient.id } })
        : Promise.resolve({ items: [] }),
    [api, patient.id, staff],
  );
  const providers = useLoad(
    () =>
      staff && can("patient:assign_provider") && session
        ? api.call(apiRoutes.listOrganizationProviders, {
            params: { organizationId: session.activeOrganizationId },
          })
        : Promise.resolve({ items: [] }),
    [api, staff, session?.activeOrganizationId],
  );

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      team.reload();
      setPhysician("");
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  const addressText = patient.address
    ? [
        patient.address.line1,
        patient.address.line2,
        patient.address.city,
        patient.address.district,
        patient.address.state,
        patient.address.postalCode,
        patient.address.country,
      ]
        .filter(Boolean)
        .join(", ")
    : null;

  return (
    <>
      <div className="cb-grid-2">
        <Card>
          <CardHeader>{t("overview.summary")}</CardHeader>
          <CardBody>
            <DescriptionList
              items={[
                {
                  label: t("patient.field.patientId"),
                  value: <span className="cb-mono">{patient.patientCode}</span>,
                },
                {
                  label: t("patient.field.dateOfBirth"),
                  value: `${formatDate(patient.dateOfBirth, { dateStyle: "long" })} (${t("detail.years", { age: patient.age })})`,
                },
                { label: t("patient.field.gender"), value: t(`gender.${patient.gender}`) },
                { label: t("patient.field.bloodGroup"), value: patient.bloodGroup },
                { label: t("patient.field.preferredLanguage"), value: patient.preferredLanguage },
              ]}
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader>{t("overview.contact")}</CardHeader>
          <CardBody>
            <DescriptionList
              items={[
                {
                  label: t("patient.field.mobile"),
                  value: patient.mobile ? (
                    <span className="cb-inline">
                      <span dir="ltr">{patient.mobile}</span>
                      {patient.mobileVerified ? (
                        <Badge tone="success">{t("patient.verified")}</Badge>
                      ) : (
                        <Badge tone="warning">{t("patient.unverified")}</Badge>
                      )}
                    </span>
                  ) : null,
                },
                { label: t("patient.field.email"), value: patient.email },
                { label: t("overview.address"), value: addressText },
                {
                  label: t("patient.section.emergency"),
                  value: patient.emergencyContact
                    ? `${patient.emergencyContact.name} (${patient.emergencyContact.relationship}) ${patient.emergencyContact.phone}`
                    : null,
                },
              ]}
            />
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader>{staff ? t("overview.orgs.staff") : t("overview.orgs.self")}</CardHeader>
        <CardBody>
          {patient.organizations.length === 0 ? (
            <p className="cb-muted">{t("overview.orgs.none")}</p>
          ) : (
            <DescriptionList
              items={patient.organizations.map((o) => ({
                label: o.organizationName,
                value: (
                  <span className="cb-inline">
                    <span className="cb-mono">{o.mrn}</span>
                    <span className="cb-muted">
                      {t("overview.since", {
                        date: formatDate(o.registeredAt, { dateStyle: "medium" }),
                      })}
                    </span>
                  </span>
                ),
              }))}
            />
          )}
        </CardBody>
      </Card>

      {staff ? (
        <Card>
          <CardHeader>{t("overview.careTeam")}</CardHeader>
          <CardBody>
            {error ? (
              <Alert tone="danger" role="alert">
                {error}
              </Alert>
            ) : null}
            {team.state.status === "ready" && team.state.data.items.length === 0 ? (
              <p className="cb-muted">{t("overview.careTeam.none")}</p>
            ) : null}
            {team.state.status === "ready" && team.state.data.items.length > 0 ? (
              <ul className="cb-list">
                {team.state.data.items.map((r) => (
                  <li key={r.id} className="cb-list__item">
                    <div className="cb-inline">
                      <strong>{r.providerName}</strong>
                      <Badge>{t(`careBasis.${r.basis}`)}</Badge>
                      {can("patient:assign_provider") ? (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            void act(() =>
                              api.call(apiRoutes.endCareRelationship, {
                                params: { patientId: patient.id, relationshipId: r.id },
                              }),
                            )
                          }
                        >
                          {t("overview.careTeam.end")}
                        </Button>
                      ) : null}
                    </div>
                    <span className="cb-list__meta">
                      {t("overview.since", {
                        date: formatDate(r.startedAt, { dateStyle: "medium" }),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {can("patient:assign_provider") &&
            providers.state.status === "ready" &&
            providers.state.data.items.length > 0 ? (
              <div className="cb-inline" style={{ marginBlockStart: "1rem", alignItems: "end" }}>
                <Select
                  label={t("overview.careTeam.assign")}
                  value={physician}
                  onChange={(e) => setPhysician(e.target.value)}
                >
                  <option value="">{t("form.choose")}</option>
                  {providers.state.data.items.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.fullName}
                    </option>
                  ))}
                </Select>
                <Button
                  disabled={!physician || busy}
                  onClick={() =>
                    void act(() =>
                      api.call(apiRoutes.assignProvider, {
                        params: { patientId: patient.id },
                        body: { providerUserId: physician },
                      }),
                    )
                  }
                >
                  {t("overview.careTeam.assignButton")}
                </Button>
              </div>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      {!patient.access.canViewClinical ? (
        <Alert tone="info">{t("overview.noClinical")}</Alert>
      ) : null}
    </>
  );
}
