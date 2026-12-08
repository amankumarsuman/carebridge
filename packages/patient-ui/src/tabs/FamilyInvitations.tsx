import {
  FAMILY_RELATIONSHIPS,
  FamilyInvitationCreateSchema,
  apiRoutes,
} from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { useAuth } from "@carebridge/portal-kit";
import {
  Alert,
  Badge,
  Button,
  CardBody,
  CardHeader,
  DataTable,
  Dialog,
  EmptyState,
  Select,
  Spinner,
  TextField,
} from "@carebridge/ui";
import { useState } from "react";
import { errorMessageKey } from "../errors";
import { todayIso } from "../form";
import { useLoad } from "../hooks";

const STATUS_TONE = {
  pending: "warning",
  accepted: "success",
  declined: "neutral",
  cancelled: "neutral",
  expired: "neutral",
} as const;

/** Adults are never added directly: the other person must accept, and can revoke later. */
export function InviteAdultDialog({
  open,
  onClose,
  patientId,
  onSent,
}: {
  open: boolean;
  onClose(): void;
  patientId: string;
  onSent(): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const [code, setCode] = useState("");
  const [dob, setDob] = useState("");
  const [relationship, setRelationship] = useState("spouse");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setSent(false);
    setError(null);
    onClose();
  };

  const submit = async () => {
    const parsed = FamilyInvitationCreateSchema.safeParse({
      inviteePatientCode: code,
      inviteeDateOfBirth: dob,
      relationship,
    });
    if (!parsed.success) return setError(t("error.validation"));
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.createFamilyInvitation, {
        params: { patientId },
        body: parsed.data,
      });
      setCode("");
      setDob("");
      setSent(true);
      onSent();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={t("family.invite")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            {sent ? t("common.close") : t("common.cancel")}
          </Button>
          {sent ? null : (
            <Button loading={busy} disabled={!code.trim() || !dob} onClick={() => void submit()}>
              {t("family.invite.send")}
            </Button>
          )}
        </>
      }
    >
      {sent ? <Alert tone="success">{t("family.invite.sent")}</Alert> : null}
      <Alert tone="info">{t("family.invite.help")}</Alert>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <TextField
        label={t("patient.field.patientId")}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="PAT-2026-000001"
        autoComplete="off"
      />
      <TextField
        label={t("patient.field.dateOfBirth")}
        type="date"
        max={todayIso()}
        value={dob}
        onChange={(e) => setDob(e.target.value)}
      />
      <Select
        label={t("family.relationship")}
        value={relationship}
        onChange={(e) => setRelationship(e.target.value)}
      >
        {FAMILY_RELATIONSHIPS.map((r) => (
          <option key={r} value={r}>
            {t(`relationship.${r}`)}
          </option>
        ))}
      </Select>
    </Dialog>
  );
}

/** Pending, accepted and past invitations for this record. The invitee accepts or declines here. */
export function InvitationsSection({
  patientId,
  refreshKey,
  onChanged,
}: {
  patientId: string;
  refreshKey: number;
  onChanged(): void;
}) {
  const { t, formatDate } = useI18n();
  const { api } = useAuth();
  const { state, reload } = useLoad(
    () => api.call(apiRoutes.listFamilyInvitations, { params: { patientId } }),
    [api, patientId, refreshKey],
  );
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      reload();
      onChanged();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    }
  };

  return (
    <>
      <CardHeader>{t("family.invitations.title")}</CardHeader>
      <CardBody flush>
        {error ? (
          <div style={{ padding: "1rem 1.5rem 0" }}>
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
        {state.status === "ready" && state.data.items.length === 0 ? (
          <EmptyState icon="users" title={t("family.invitations.empty")} />
        ) : null}
        {state.status === "ready" && state.data.items.length > 0 ? (
          <DataTable
            caption={t("family.invitations.title")}
            rows={state.data.items}
            rowKey={(i) => i.id}
            columns={[
              {
                key: "direction",
                header: t("family.invitations.direction"),
                render: (i) => t(`family.invitations.${i.direction}`),
              },
              { key: "who", header: t("list.col.patientId"), render: (i) => i.otherParty },
              {
                key: "relationship",
                header: t("family.relationship"),
                render: (i) => t(`relationship.${i.relationship}`),
              },
              {
                key: "status",
                header: t("list.col.status"),
                render: (i) => (
                  <Badge tone={STATUS_TONE[i.status]}>
                    {t(`family.invitations.status.${i.status}`)}
                  </Badge>
                ),
              },
              {
                key: "expires",
                header: t("family.invitations.expires"),
                render: (i) => formatDate(i.expiresAt, { dateStyle: "medium" }),
              },
              {
                key: "actions",
                pin: "end",
                header: t("list.col.actions"),
                render: (i) => {
                  if (i.status !== "pending") return null;
                  if (i.direction === "incoming") {
                    return (
                      <span className="cb-inline">
                        <Button
                          onClick={() =>
                            void run(() =>
                              api.call(apiRoutes.respondFamilyInvitation, {
                                params: { patientId, invitationId: i.id },
                                body: { decision: "accept" },
                              }),
                            )
                          }
                        >
                          {t("family.invitations.accept")}
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() =>
                            void run(() =>
                              api.call(apiRoutes.respondFamilyInvitation, {
                                params: { patientId, invitationId: i.id },
                                body: { decision: "decline" },
                              }),
                            )
                          }
                        >
                          {t("family.invitations.decline")}
                        </Button>
                      </span>
                    );
                  }
                  return (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        void run(() =>
                          api.call(apiRoutes.cancelFamilyInvitation, {
                            params: { patientId, invitationId: i.id },
                          }),
                        )
                      }
                    >
                      {t("common.cancel")}
                    </Button>
                  );
                },
              },
            ]}
          />
        ) : null}
      </CardBody>
    </>
  );
}

/** Who can manage this record. The record owner can revoke any of them at any time. */
export function RepresentativesSection({
  patientId,
  refreshKey,
}: {
  patientId: string;
  refreshKey: number;
}) {
  const { t, formatDate } = useI18n();
  const { api } = useAuth();
  const { state, reload } = useLoad(
    () => api.call(apiRoutes.listRepresentatives, { params: { patientId } }),
    [api, patientId, refreshKey],
  );
  const [error, setError] = useState<string | null>(null);

  const revoke = async (linkId: string) => {
    setError(null);
    try {
      await api.call(apiRoutes.revokeRepresentative, { params: { patientId, linkId } });
      reload();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    }
  };

  return (
    <>
      <CardHeader>{t("family.reps.title")}</CardHeader>
      <CardBody flush>
        <p className="cb-muted" style={{ padding: "1rem 1.5rem 0" }}>
          {t("family.reps.help")}
        </p>
        {error ? (
          <div style={{ padding: "1rem 1.5rem 0" }}>
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
          </div>
        ) : null}
        {state.status === "ready" && state.data.items.length === 0 ? (
          <EmptyState icon="shield" title={t("family.reps.empty")} />
        ) : null}
        {state.status === "ready" && state.data.items.length > 0 ? (
          <DataTable
            caption={t("family.reps.title")}
            rows={state.data.items}
            rowKey={(r) => r.linkId}
            columns={[
              { key: "name", header: t("list.col.name"), render: (r) => r.fullName },
              {
                key: "relationship",
                header: t("family.relationship"),
                render: (r) => t(`relationship.${r.relationship}`),
              },
              {
                key: "role",
                header: t("family.representation"),
                render: (r) => <Badge tone="info">{t(`representation.${r.representation}`)}</Badge>,
              },
              {
                key: "since",
                header: t("family.reps.since"),
                render: (r) => formatDate(r.startedAt, { dateStyle: "medium" }),
              },
              {
                key: "actions",
                pin: "end",
                header: t("list.col.actions"),
                render: (r) => (
                  <Button variant="secondary" onClick={() => void revoke(r.linkId)}>
                    {t("family.reps.revoke")}
                  </Button>
                ),
              },
            ]}
          />
        ) : null}
      </CardBody>
    </>
  );
}
