import { apiRoutes, type PatientStatus } from "@carebridge/contracts";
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
  PageHeader,
  Pagination,
  Select,
  Spinner,
  Textarea,
  TextField,
} from "@carebridge/ui";
import { useState } from "react";
import { ACTION_LABELS } from "./actions";
import { errorMessageKey } from "./errors";
import { useDebounced, useLoad } from "./hooks";
import { MergeRequestsCard } from "./MergeRequestsCard";

/** Platform administration: minimal patient list, account status, controlled merge, emergency-access alerts. */
export function AdminPatientsPage() {
  const { t, formatDate } = useI18n();
  const { api } = useAuth();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [statusTarget, setStatusTarget] = useState<{
    id: string;
    code: string;
    to: "active" | "inactive";
  } | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [mergeKey, setMergeKey] = useState(0);
  const search = useDebounced(q, 300);

  const list = useLoad(
    () =>
      api.call(apiRoutes.platformPatients, {
        query: {
          ...(search ? { q: search } : {}),
          ...(status ? { status: status as PatientStatus } : {}),
          page,
          pageSize: 10,
        },
      }),
    [api, search, status, page],
  );
  const [alertsOnly, setAlertsOnly] = useState(true);
  const logs = useLoad(
    () =>
      api.call(apiRoutes.platformPatientAccessLogs, {
        query: { alertsOnly: alertsOnly ? "true" : "false", page: 1, pageSize: 10 },
      }),
    [api, alertsOnly],
  );
  const data = list.state.status === "ready" ? list.state.data : null;

  const toggle = (id: string) =>
    setSelected((cur) =>
      cur.includes(id)
        ? cur.filter((x) => x !== id)
        : cur.length >= 2
          ? [cur[1] as string, id]
          : [...cur, id],
    );

  return (
    <div className="cb-page">
      <PageHeader
        title={t("admin.patients.title")}
        description={t("admin.patients.description")}
        actions={
          <Button disabled={selected.length !== 2} onClick={() => setMergeOpen(true)}>
            {t("admin.merge.open")}
          </Button>
        }
      />
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <Card>
        <form className="cb-toolbar" role="search" onSubmit={(e) => e.preventDefault()}>
          <div className="cb-toolbar__wide">
            <TextField
              label={t("list.search")}
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Select
            label={t("list.col.status")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t("list.any")}</option>
            {(["active", "inactive", "merged"] as const).map((s) => (
              <option key={s} value={s}>
                {t(`patientStatus.${s}`)}
              </option>
            ))}
          </Select>
        </form>
        {list.state.status === "loading" ? (
          <div style={{ padding: "1.5rem" }}>
            <Spinner label={t("common.loading")} />
          </div>
        ) : null}
        {list.state.status === "error" ? (
          <div style={{ padding: "1.5rem" }}>
            <Alert tone="danger" role="alert">
              {t(errorMessageKey(list.state.error))}
            </Alert>
          </div>
        ) : null}
        {data && data.items.length === 0 ? (
          <EmptyState icon="users" title={t("list.empty.title")} />
        ) : null}
        {data && data.items.length > 0 ? (
          <>
            <DataTable
              caption={t("admin.patients.title")}
              rows={data.items}
              rowKey={(p) => p.id}
              columns={[
                {
                  key: "select",
                  header: t("admin.merge.select"),
                  render: (p) => (
                    <Checkbox
                      label={<span className="cb-visually-hidden">{p.patientCode}</span>}
                      checked={selected.includes(p.id)}
                      disabled={p.status === "merged"}
                      onChange={() => toggle(p.id)}
                    />
                  ),
                },
                {
                  key: "code",
                  header: t("list.col.patientId"),
                  render: (p) => <span className="cb-mono">{p.patientCode}</span>,
                },
                { key: "name", header: t("list.col.name"), render: (p) => p.fullName },
                { key: "year", header: t("admin.birthYear"), render: (p) => p.birthYear },
                {
                  key: "orgs",
                  header: t("admin.organizations"),
                  render: (p) => p.organizationCount,
                },
                {
                  key: "account",
                  header: t("admin.account"),
                  render: (p) =>
                    p.hasAccount ? <Badge tone="success">{t("admin.hasAccount")}</Badge> : "—",
                },
                {
                  key: "status",
                  header: t("list.col.status"),
                  render: (p) => (
                    <Badge
                      tone={
                        p.status === "active"
                          ? "success"
                          : p.status === "merged"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {t(`patientStatus.${p.status}`)}
                    </Badge>
                  ),
                },
                {
                  key: "actions",
                  header: t("list.col.actions"),
                  render: (p) =>
                    p.status === "merged" ? null : (
                      <Button
                        variant="secondary"
                        onClick={() =>
                          setStatusTarget({
                            id: p.id,
                            code: p.patientCode,
                            to: p.status === "active" ? "inactive" : "active",
                          })
                        }
                      >
                        {p.status === "active" ? t("admin.deactivate") : t("admin.reactivate")}
                      </Button>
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
      </Card>

      <MergeRequestsCard refreshKey={mergeKey} onChanged={list.reload} />

      <Card>
        <CardHeader>{t("admin.logs.title")}</CardHeader>
        <CardBody flush>
          <div style={{ padding: "1rem 1.5rem" }}>
            <Checkbox
              label={t("admin.logs.alertsOnly")}
              checked={alertsOnly}
              onChange={(e) => setAlertsOnly(e.target.checked)}
            />
          </div>
          {logs.state.status === "ready" && logs.state.data.items.length === 0 ? (
            <EmptyState icon="shield" title={t("access.empty")} />
          ) : null}
          {logs.state.status === "ready" && logs.state.data.items.length > 0 ? (
            <DataTable
              caption={t("admin.logs.title")}
              rows={logs.state.data.items}
              rowKey={(e) => e.id}
              columns={[
                {
                  key: "when",
                  header: t("access.col.when"),
                  render: (e) => formatDate(e.occurredAt),
                },
                {
                  key: "patient",
                  header: t("list.col.patientId"),
                  render: (e) => <span className="cb-mono">{e.patientCode}</span>,
                },
                {
                  key: "who",
                  header: t("access.col.who"),
                  render: (e) =>
                    `${e.actorName ?? t("access.system")}${e.organizationName ? ` · ${e.organizationName}` : ""}`,
                },
                {
                  key: "action",
                  header: t("access.col.action"),
                  render: (e) =>
                    ACTION_LABELS[e.action] ? t(ACTION_LABELS[e.action] as never) : e.action,
                },
                {
                  key: "alert",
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
          ) : null}
        </CardBody>
      </Card>

      <StatusDialog
        target={statusTarget}
        onClose={() => setStatusTarget(null)}
        onDone={() => {
          setStatusTarget(null);
          setNotice(t("admin.status.done"));
          list.reload();
        }}
      />
      <MergeDialog
        open={mergeOpen}
        ids={selected}
        patients={data?.items ?? []}
        onClose={() => setMergeOpen(false)}
        onDone={() => {
          setMergeOpen(false);
          setSelected([]);
          setNotice(t("admin.merge.done"));
          setMergeKey((k) => k + 1);
          list.reload();
        }}
      />
    </div>
  );
}

function StatusDialog({
  target,
  onClose,
  onDone,
}: {
  target: { id: string; code: string; to: "active" | "inactive" } | null;
  onClose(): void;
  onDone(): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.platformSetPatientStatus, {
        params: { patientId: target.id },
        body: { status: target.to, reason: reason.trim() },
      });
      setReason("");
      onDone();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      title={target?.to === "inactive" ? t("admin.deactivate") : t("admin.reactivate")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={reason.trim().length < 10} onClick={() => void submit()}>
            {t("common.confirm")}
          </Button>
        </>
      }
    >
      {target ? <p className="cb-mono">{target.code}</p> : null}
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <Textarea
        label={t("admin.reason")}
        value={reason}
        maxLength={500}
        onChange={(e) => setReason(e.target.value)}
      />
    </Dialog>
  );
}

function MergeDialog({
  open,
  ids,
  patients,
  onClose,
  onDone,
}: {
  open: boolean;
  ids: string[];
  patients: { id: string; patientCode: string; fullName: string }[];
  onClose(): void;
  onDone(): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const [survivor, setSurvivor] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = ids
    .map((id) => patients.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const survivorId = survivor && ids.includes(survivor) ? survivor : "";

  const submit = async () => {
    const duplicate = ids.find((id) => id !== survivorId);
    if (!survivorId || !duplicate) return;
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.platformCreateMergeRequest, {
        body: {
          kind: "merge",
          survivorPatientId: survivorId,
          duplicatePatientId: duplicate,
          reason: reason.trim(),
        },
      });
      setReason("");
      setSurvivor("");
      onDone();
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
      title={t("admin.merge.title")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            loading={busy}
            disabled={!survivorId || reason.trim().length < 20}
            onClick={() => void submit()}
          >
            {t("admin.merge.confirm")}
          </Button>
        </>
      }
    >
      <Alert tone="warning">{t("admin.merge.warning")}</Alert>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <Select
        label={t("admin.merge.survivor")}
        value={survivorId}
        onChange={(e) => setSurvivor(e.target.value)}
      >
        <option value="" disabled>
          {t("form.choose")}
        </option>
        {chosen.map((p) => (
          <option key={p.id} value={p.id}>
            {p.patientCode} · {p.fullName}
          </option>
        ))}
      </Select>
      <Textarea
        label={t("admin.reason")}
        value={reason}
        maxLength={1000}
        onChange={(e) => setReason(e.target.value)}
      />
    </Dialog>
  );
}
