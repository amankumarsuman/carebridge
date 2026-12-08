import { CONSENT_SCOPES, apiRoutes, type Consent, type ConsentScope } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { useAuth } from "@carebridge/portal-kit";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Pagination,
  Select,
  Spinner,
} from "@carebridge/ui";
import { useState } from "react";
import { ACTION_LABELS } from "../actions";
import { errorMessageKey } from "../errors";
import { useLoad } from "../hooks";
import type { PatientTabProps } from "../PatientDetailPage";

const TONE = { active: "success", expired: "neutral", revoked: "danger" } as const;

export function ConsentTab({ patient }: PatientTabProps) {
  const { t } = useI18n();
  if (!patient.access.canManageConsents) {
    return (
      <Card>
        <EmptyState icon="shield" title={t("consent.managedBySelf.title")}>
          {t("consent.managedBySelf.body")}
        </EmptyState>
      </Card>
    );
  }
  return (
    <>
      <Consents patientId={patient.id} />
      <AccessHistory patientId={patient.id} />
    </>
  );
}

function Consents({ patientId }: { patientId: string }) {
  const { t, formatDate } = useI18n();
  const { api } = useAuth();
  const { state, reload } = useLoad(
    () => api.call(apiRoutes.listConsents, { params: { patientId } }),
    [api, patientId],
  );
  const [grantOpen, setGrantOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const revoke = async (consent: Consent) => {
    setError(null);
    try {
      await api.call(apiRoutes.revokeConsent, { params: { patientId, consentId: consent.id } });
      reload();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    }
  };

  const rows = state.status === "ready" ? state.data.items : [];
  return (
    <Card>
      <CardHeader>{t("consent.title")}</CardHeader>
      <CardBody flush>
        <div style={{ padding: "1rem 1.5rem" }} className="cb-inline">
          <p className="cb-muted" style={{ flex: 1 }}>
            {t("consent.help")}
          </p>
          <Button onClick={() => setGrantOpen(true)}>{t("consent.grant")}</Button>
        </div>
        {error ? (
          <div style={{ padding: "0 1.5rem 1rem" }}>
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
          </div>
        ) : null}
        {state.status === "loading" ? (
          <div style={{ padding: "1.5rem" }}>
            <Spinner label={t("common.loading")} />
          </div>
        ) : null}
        {state.status === "ready" && rows.length > 0 ? (
          <DataTable
            caption={t("consent.title")}
            rows={rows}
            rowKey={(c) => c.id}
            columns={[
              {
                key: "purpose",
                header: t("consent.col.purpose"),
                render: (c) => t(`consentPurpose.${c.purpose}`),
              },
              {
                key: "who",
                header: t("consent.col.who"),
                render: (c) => c.granteeOrganizationName ?? "—",
              },
              {
                key: "scope",
                header: t("consent.col.scope"),
                render: (c) =>
                  c.scope.length ? c.scope.map((s) => t(`scope.${s}`)).join(", ") : "—",
              },
              {
                key: "source",
                header: t("consent.col.source"),
                render: (c) =>
                  c.purpose === "data_sharing"
                    ? (c.sourceOrganizationName ?? t("consent.allSources"))
                    : "—",
              },
              {
                key: "expires",
                header: t("consent.col.expires"),
                render: (c) =>
                  c.expiresAt ? formatDate(c.expiresAt, { dateStyle: "medium" }) : "—",
              },
              {
                key: "status",
                header: t("list.col.status"),
                render: (c) => (
                  <Badge tone={TONE[c.status]}>{t(`consentStatus.${c.status}`)}</Badge>
                ),
              },
              {
                key: "actions",
                header: t("list.col.actions"),
                render: (c) =>
                  c.status === "active" && c.purpose !== "privacy_notice" ? (
                    <Button variant="ghost" onClick={() => void revoke(c)}>
                      {t("consent.revoke")}
                    </Button>
                  ) : null,
              },
            ]}
          />
        ) : null}
      </CardBody>
      <GrantDialog
        open={grantOpen}
        onClose={() => setGrantOpen(false)}
        patientId={patientId}
        onGranted={reload}
      />
    </Card>
  );
}

function GrantDialog({
  open,
  onClose,
  patientId,
  onGranted,
}: {
  open: boolean;
  onClose(): void;
  patientId: string;
  onGranted(): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const directory = useLoad(
    () =>
      open
        ? api.call(apiRoutes.directoryOrganizations, { query: {} })
        : Promise.resolve({ items: [] }),
    [api, open],
  );
  const [org, setOrg] = useState("");
  const [source, setSource] = useState("");
  const [scope, setScope] = useState<ConsentScope[]>(["documents"]);
  const [months, setMonths] = useState("12");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const orgs = directory.state.status === "ready" ? directory.state.data.items : [];

  const grant = async () => {
    setBusy(true);
    setError(null);
    try {
      const expiresAt = new Date(Date.now() + Number(months) * 30 * 86_400_000).toISOString();
      await api.call(apiRoutes.grantConsent, {
        params: { patientId },
        body: {
          granteeOrganizationId: org,
          scope,
          expiresAt,
          ...(source ? { sourceOrganizationId: source } : {}),
        },
      });
      onGranted();
      onClose();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("consent.grant")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={!org || scope.length === 0} onClick={() => void grant()}>
            {t("consent.grant")}
          </Button>
        </>
      }
    >
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <Select label={t("consent.shareWith")} value={org} onChange={(e) => setOrg(e.target.value)}>
        <option value="" disabled>
          {t("form.choose")}
        </option>
        {orgs.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name} ({t(`orgType.${o.type}`)})
          </option>
        ))}
      </Select>
      <Select
        label={t("consent.col.source")}
        value={source}
        onChange={(e) => setSource(e.target.value)}
      >
        <option value="">{t("consent.allSources")}</option>
        {orgs.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </Select>
      <fieldset className="cb-form-section">
        <legend>{t("consent.col.scope")}</legend>
        {CONSENT_SCOPES.map((s) => (
          <Checkbox
            key={s}
            label={t(`scope.${s}`)}
            checked={scope.includes(s)}
            onChange={(e) =>
              setScope(e.target.checked ? [...scope, s] : scope.filter((x) => x !== s))
            }
          />
        ))}
      </fieldset>
      <Select
        label={t("consent.duration")}
        value={months}
        onChange={(e) => setMonths(e.target.value)}
      >
        {["3", "6", "12", "24"].map((m) => (
          <option key={m} value={m}>
            {t("consent.months", { count: m })}
          </option>
        ))}
      </Select>
    </Dialog>
  );
}

function AccessHistory({ patientId }: { patientId: string }) {
  const { t, formatDate } = useI18n();
  const { api } = useAuth();
  const [page, setPage] = useState(1);
  const { state } = useLoad(
    () =>
      api.call(apiRoutes.accessHistory, { params: { patientId }, query: { page, pageSize: 10 } }),
    [api, patientId, page],
  );
  const data = state.status === "ready" ? state.data : null;

  return (
    <Card>
      <CardHeader>{t("access.title")}</CardHeader>
      <CardBody flush>
        <p className="cb-muted" style={{ padding: "1rem 1.5rem" }}>
          {t("access.help")}
        </p>
        {state.status === "loading" ? (
          <div style={{ padding: "1.5rem" }}>
            <Spinner label={t("common.loading")} />
          </div>
        ) : null}
        {data && data.items.length === 0 ? (
          <EmptyState icon="shield" title={t("access.empty")} />
        ) : null}
        {data && data.items.length > 0 ? (
          <>
            <DataTable
              caption={t("access.title")}
              rows={data.items}
              rowKey={(e) => e.id}
              columns={[
                {
                  key: "when",
                  header: t("access.col.when"),
                  render: (e) => formatDate(e.occurredAt),
                },
                {
                  key: "who",
                  header: t("access.col.who"),
                  render: (e) => e.actorName ?? t("access.system"),
                },
                {
                  key: "org",
                  header: t("common.organization"),
                  render: (e) => e.organizationName ?? "—",
                },
                {
                  key: "action",
                  header: t("access.col.action"),
                  render: (e) =>
                    ACTION_LABELS[e.action] ? t(ACTION_LABELS[e.action] as never) : e.action,
                },
                {
                  key: "basis",
                  header: t("access.col.basis"),
                  render: (e) => (e.basis ? t(`basis.${e.basis}`) : "—"),
                },
                {
                  key: "outcome",
                  header: t("access.col.outcome"),
                  render: (e) => (
                    <span className="cb-inline">
                      <Badge tone={e.outcome === "allowed" ? "success" : "danger"}>
                        {t(`outcome.${e.outcome}`)}
                      </Badge>
                      {e.alert ? <Badge tone="danger">{t("access.alert")}</Badge> : null}
                    </span>
                  ),
                },
              ]}
            />
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPageChange={setPage}
              labels={{
                previous: t("list.previous"),
                next: t("list.next"),
                summary: t("list.summary", {
                  from: (data.page - 1) * data.pageSize + 1,
                  to: Math.min(data.page * data.pageSize, data.total),
                  total: data.total,
                }),
              }}
            />
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}
