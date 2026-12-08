import { apiRoutes, type PatientDetail } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { useAuth } from "@carebridge/portal-kit";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Spinner,
  Tabs,
  type TabItem,
} from "@carebridge/ui";
import { useParams, useSearchParams, Link } from "react-router-dom";
import { errorMessageKey } from "./errors";
import { useLoad } from "./hooks";
import { ConsentTab } from "./tabs/ConsentTab";
import { DocumentsTab } from "./tabs/DocumentsTab";
import { FamilyTab } from "./tabs/FamilyTab";
import { HistoryTab } from "./tabs/HistoryTab";
import { ModuleTab } from "./tabs/ModuleTab";
import { OverviewTab } from "./tabs/OverviewTab";
import { PersonalTab } from "./tabs/PersonalTab";
import { ApiClientError } from "@carebridge/portal-kit";

const TAB_IDS = [
  "overview",
  "personal",
  "history",
  "appointments",
  "consultations",
  "diagnoses",
  "prescriptions",
  "labs",
  "documents",
  "family",
  "consent",
] as const;
type TabId = (typeof TAB_IDS)[number];

export interface PatientTabProps {
  patient: PatientDetail;
  reload(): void;
  basePath: string;
}

/** Route wrapper for staff portals: /patients/:patientId */
export function PatientDetailRoute({ basePath = "/patients" }: { basePath?: string }) {
  const { patientId } = useParams();
  return patientId ? <PatientDetailPage patientId={patientId} basePath={basePath} /> : null;
}

/** Route wrapper for the patient portal: /records (own record) or /records/:patientId (a family member). */
export function MyRecordRoute({ basePath = "/records" }: { basePath?: string }) {
  const { patientId } = useParams();
  const { api } = useAuth();
  const mine = useLoad(
    () => (patientId ? Promise.resolve(null) : api.call(apiRoutes.myPatient)),
    [api, patientId],
  );
  if (patientId) return <PatientDetailPage patientId={patientId} basePath={basePath} />;
  if (mine.state.status === "ready" && mine.state.data)
    return <PatientDetailPage patientId={mine.state.data.id} basePath={basePath} />;
  return <LoadStatus state={mine.state} />;
}

function LoadStatus({ state }: { state: ReturnType<typeof useLoad<unknown>>["state"] }) {
  const { t } = useI18n();
  if (state.status === "error") {
    return (
      <Card>
        <EmptyState
          icon="file"
          title={t(
            state.error instanceof ApiClientError && state.error.status === 404
              ? "detail.notFound.title"
              : "error.generic",
          )}
        >
          {t(errorMessageKey(state.error))}
        </EmptyState>
      </Card>
    );
  }
  return <Spinner label={t("common.loading")} />;
}

export function PatientDetailPage({
  patientId,
  basePath,
}: {
  patientId: string;
  basePath: string;
}) {
  const { t, formatDate } = useI18n();
  const { api } = useAuth();
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const active: TabId = (TAB_IDS as readonly string[]).includes(requested ?? "")
    ? (requested as TabId)
    : "overview";

  const { state, reload } = useLoad(
    () => api.call(apiRoutes.getPatient, { params: { patientId } }),
    [api, patientId],
  );

  if (state.status !== "ready") return <LoadStatus state={state} />;
  const patient = state.data;
  const props: PatientTabProps = { patient, reload, basePath };

  const tabs: TabItem[] = TAB_IDS.map((id) => ({ id, label: t(`tab.${id}`) }));
  const setTab = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("tab", id);
    next.delete("edit");
    setParams(next, { replace: true });
  };

  const panel: Record<TabId, React.ReactNode> = {
    overview: <OverviewTab {...props} />,
    personal: <PersonalTab {...props} startEditing={params.get("edit") === "1"} />,
    history: <HistoryTab {...props} />,
    appointments: <ModuleTab {...props} module="appointments" clinical={false} />,
    consultations: <ModuleTab {...props} module="consultations" clinical />,
    diagnoses: <ModuleTab {...props} module="diagnoses" clinical />,
    prescriptions: <ModuleTab {...props} module="prescriptions" clinical />,
    labs: <ModuleTab {...props} module="labs" clinical />,
    documents: <DocumentsTab {...props} />,
    family: <FamilyTab {...props} />,
    consent: <ConsentTab {...props} />,
  };

  return (
    <div className="cb-page">
      <Link to={basePath} className="cb-muted">
        ← {basePath === "/records" ? t("nav.records") : t("nav.patients")}
      </Link>

      <Card>
        <CardBody>
          <div className="cb-profile">
            <Avatar name={patient.fullName} />
            <div>
              <h1>{patient.fullName}</h1>
              <div className="cb-profile__meta">
                <span className="cb-mono" title={t("patient.field.patientId")}>
                  {patient.patientCode}
                </span>
                <span>
                  {t("detail.ageSex", { age: patient.age, gender: t(`gender.${patient.gender}`) })}
                </span>
                {patient.organizations.map((o) => (
                  <span
                    key={o.organizationId}
                    className="cb-mono"
                    title={`${t("list.col.mrn")} · ${o.organizationName}`}
                  >
                    {o.mrn}
                  </span>
                ))}
                <Badge tone={patient.status === "active" ? "success" : "neutral"}>
                  {t(`patientStatus.${patient.status}`)}
                </Badge>
                <Badge tone={patient.access.basis === "break_glass" ? "danger" : "info"}>
                  {t(`basis.${patient.access.basis}`)}
                </Badge>
              </div>
            </div>
          </div>
        </CardBody>
      </Card>

      {patient.access.basis === "break_glass" ? (
        <Alert tone="danger" role="alert" title={t("emergency.active")}>
          {t("emergency.activeBody", {
            until: patient.access.expiresAt ? formatDate(patient.access.expiresAt) : "",
          })}
        </Alert>
      ) : null}
      {patient.status !== "active" ? <Alert tone="warning">{t("detail.inactive")}</Alert> : null}

      <Tabs tabs={tabs} activeId={active} onChange={setTab} label={t("detail.tabs")}>
        {panel[active]}
      </Tabs>
      <Button variant="ghost" onClick={reload} className="cb-visually-hidden">
        {t("common.refresh")}
      </Button>
    </div>
  );
}
