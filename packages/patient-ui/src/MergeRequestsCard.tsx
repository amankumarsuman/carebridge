import { apiRoutes, type MergeRequest } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { useAuth } from "@carebridge/portal-kit";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DataTable,
  Dialog,
  EmptyState,
  Spinner,
  Textarea,
} from "@carebridge/ui";
import { useState } from "react";
import { errorMessageKey } from "./errors";
import { useLoad } from "./hooks";

const STATUS_TONE = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
} as const;

type Decision = { request: MergeRequest; action: "reject" } | null;

/** Two-person merge workflow: pending requests, decisions, and the merge history with reversal requests. */
export function MergeRequestsCard({
  refreshKey,
  onChanged,
}: {
  /** Changes when a request is created elsewhere on the page. */
  refreshKey: number;
  onChanged(): void;
}) {
  const { t, formatDate } = useI18n();
  const { api, session } = useAuth();
  const me = session?.user.id;
  const requests = useLoad(
    () => api.call(apiRoutes.platformMergeRequests, { query: { page: 1, pageSize: 25 } }),
    [api, refreshKey],
  );
  const history = useLoad(() => api.call(apiRoutes.platformMergeHistory, {}), [api, refreshKey]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Decision>(null);
  const [reversing, setReversing] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = () => {
    requests.reload();
    history.reload();
    onChanged();
  };

  const act = async (
    request: MergeRequest,
    route:
      typeof apiRoutes.platformApproveMergeRequest | typeof apiRoutes.platformCancelMergeRequest,
    done: string,
  ) => {
    setError(null);
    setNotice(null);
    setBusyId(request.id);
    try {
      await api.call(route, { params: { requestId: request.id } });
      setNotice(done);
      refresh();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusyId(null);
    }
  };

  const items = requests.state.status === "ready" ? requests.state.data.items : [];

  return (
    <Card>
      <CardHeader>{t("merge.requests.title")}</CardHeader>
      <CardBody flush>
        <p className="cb-muted" style={{ padding: "1rem 1.5rem 0" }}>
          {t("merge.requests.help")}
        </p>
        {notice ? (
          <div style={{ padding: "1rem 1.5rem 0" }}>
            <Alert tone="success">{notice}</Alert>
          </div>
        ) : null}
        {error ? (
          <div style={{ padding: "1rem 1.5rem 0" }}>
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
          </div>
        ) : null}
        {requests.state.status === "loading" ? (
          <div style={{ padding: "1.5rem" }}>
            <Spinner label={t("common.loading")} />
          </div>
        ) : null}
        {requests.state.status === "ready" && items.length === 0 ? (
          <EmptyState icon="shield" title={t("merge.requests.empty")} />
        ) : null}
        {items.length > 0 ? (
          <DataTable
            caption={t("merge.requests.title")}
            rows={items}
            rowKey={(r) => r.id}
            columns={[
              {
                key: "kind",
                header: t("merge.col.kind"),
                render: (r) => t(`merge.kind.${r.kind}`),
              },
              {
                key: "records",
                header: t("merge.col.records"),
                render: (r) => (
                  <span className="cb-mono">
                    {r.duplicate.patientCode} → {r.survivor.patientCode}
                  </span>
                ),
              },
              {
                key: "by",
                header: t("merge.col.requestedBy"),
                render: (r) => `${r.requestedByName} · ${formatDate(r.requestedAt)}`,
              },
              { key: "reason", header: t("admin.reason"), render: (r) => r.reason },
              {
                key: "status",
                header: t("list.col.status"),
                render: (r) => (
                  <Badge tone={STATUS_TONE[r.status]}>{t(`merge.status.${r.status}`)}</Badge>
                ),
              },
              {
                key: "actions",
                pin: "end",
                header: t("list.col.actions"),
                render: (r) => {
                  if (r.status !== "pending") return null;
                  if (r.requestedByUserId === me) {
                    return (
                      <span className="cb-inline">
                        <span className="cb-muted">{t("merge.ownRequest")}</span>
                        <Button
                          variant="ghost"
                          loading={busyId === r.id}
                          onClick={() =>
                            void act(r, apiRoutes.platformCancelMergeRequest, t("merge.cancelled"))
                          }
                        >
                          {t("merge.cancel")}
                        </Button>
                      </span>
                    );
                  }
                  return (
                    <span className="cb-inline">
                      <Button
                        loading={busyId === r.id}
                        onClick={() =>
                          void act(r, apiRoutes.platformApproveMergeRequest, t("merge.approved"))
                        }
                      >
                        {t("merge.approve")}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => setRejecting({ request: r, action: "reject" })}
                      >
                        {t("merge.reject")}
                      </Button>
                    </span>
                  );
                },
              },
            ]}
          />
        ) : null}
      </CardBody>

      <CardHeader>{t("merge.history.title")}</CardHeader>
      <CardBody flush>
        {history.state.status === "ready" && history.state.data.items.length === 0 ? (
          <EmptyState icon="shield" title={t("merge.history.empty")} />
        ) : null}
        {history.state.status === "ready" && history.state.data.items.length > 0 ? (
          <DataTable
            caption={t("merge.history.title")}
            rows={history.state.data.items}
            rowKey={(h) => h.id}
            columns={[
              {
                key: "kind",
                header: t("merge.col.kind"),
                render: (h) => t(`merge.kind.${h.kind}`),
              },
              {
                key: "records",
                header: t("merge.col.records"),
                render: (h) => (
                  <span className="cb-mono">
                    {h.mergedPatient.patientCode} → {h.survivor.patientCode}
                  </span>
                ),
              },
              {
                key: "by",
                header: t("merge.col.requestedBy"),
                render: (h) => `${h.mergedByName} · ${formatDate(h.createdAt)}`,
              },
              { key: "reason", header: t("admin.reason"), render: (h) => h.reason },
              {
                key: "actions",
                pin: "end",
                header: t("list.col.actions"),
                render: (h) =>
                  h.kind === "merge" && h.reversible ? (
                    <Button variant="secondary" onClick={() => setReversing(h.id)}>
                      {t("merge.reversal")}
                    </Button>
                  ) : null,
              },
            ]}
          />
        ) : null}
      </CardBody>

      <RejectDialog
        decision={rejecting}
        onClose={() => setRejecting(null)}
        onDone={() => {
          setRejecting(null);
          setNotice(t("merge.rejected"));
          refresh();
        }}
      />
      <ReversalDialog
        historyId={reversing}
        onClose={() => setReversing(null)}
        onDone={() => {
          setReversing(null);
          setNotice(t("merge.requested"));
          refresh();
        }}
      />
    </Card>
  );
}

function RejectDialog({
  decision,
  onClose,
  onDone,
}: {
  decision: Decision;
  onClose(): void;
  onDone(): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!decision) return;
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.platformRejectMergeRequest, {
        params: { requestId: decision.request.id },
        body: { note: note.trim() },
      });
      setNote("");
      onDone();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={decision !== null}
      onClose={onClose}
      title={t("merge.reject")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={note.trim().length < 3} onClick={() => void submit()}>
            {t("common.confirm")}
          </Button>
        </>
      }
    >
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <Textarea
        label={t("merge.rejectNote")}
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
      />
    </Dialog>
  );
}

function ReversalDialog({
  historyId,
  onClose,
  onDone,
}: {
  historyId: string | null;
  onClose(): void;
  onDone(): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!historyId) return;
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.platformCreateMergeRequest, {
        body: { kind: "unmerge", historyId, reason: reason.trim() },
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
      open={historyId !== null}
      onClose={onClose}
      title={t("merge.reversal")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={reason.trim().length < 20} onClick={() => void submit()}>
            {t("merge.reversal")}
          </Button>
        </>
      }
    >
      <Alert tone="info">{t("merge.reversalHelp")}</Alert>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <Textarea
        label={t("admin.reason")}
        value={reason}
        maxLength={1000}
        onChange={(e) => setReason(e.target.value)}
      />
    </Dialog>
  );
}
