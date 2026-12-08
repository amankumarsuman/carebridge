import {
  AddFamilyMemberSchema,
  FAMILY_RELATIONSHIPS,
  GENDERS,
  apiRoutes,
} from "@carebridge/contracts";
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
  Select,
  Spinner,
  TextField,
} from "@carebridge/ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import { LANGUAGES } from "../DemographicsFields";
import { errorMessageKey } from "../errors";
import { todayIso } from "../form";
import { useLoad } from "../hooks";
import type { PatientTabProps } from "../PatientDetailPage";
import { InvitationsSection, InviteAdultDialog, RepresentativesSection } from "./FamilyInvitations";

export function FamilyTab({ patient, basePath }: PatientTabProps) {
  const { t } = useI18n();
  const { api } = useAuth();
  const allowed = patient.access.canManageFamily;
  const { state, reload } = useLoad(
    () =>
      allowed
        ? api.call(apiRoutes.listFamily, { params: { patientId: patient.id } })
        : Promise.resolve({ items: [] }),
    [api, patient.id, allowed],
  );
  const [addOpen, setAddOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const isSelf = patient.access.level === "self";
  const [error, setError] = useState<string | null>(null);

  if (!allowed) {
    return (
      <Card>
        <EmptyState icon="users" title={t("family.managedBySelf.title")}>
          {t("family.managedBySelf.body")}
        </EmptyState>
      </Card>
    );
  }

  const end = async (linkId: string) => {
    setError(null);
    try {
      await api.call(apiRoutes.endFamilyLink, { params: { patientId: patient.id, linkId } });
      reload();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    }
  };

  return (
    <Card>
      <CardHeader>{t("tab.family")}</CardHeader>
      <CardBody flush>
        <div style={{ padding: "1rem 1.5rem" }} className="cb-inline">
          <p className="cb-muted" style={{ flex: 1 }}>
            {t("family.help")}
          </p>
          <Button variant="secondary" onClick={() => setInviteOpen(true)}>
            {t("family.invite")}
          </Button>
          <Button onClick={() => setAddOpen(true)}>{t("family.add")}</Button>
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
        {state.status === "ready" && state.data.items.length === 0 ? (
          <EmptyState icon="users" title={t("family.empty.title")}>
            {t("family.empty.body")}
          </EmptyState>
        ) : null}
        {state.status === "ready" && state.data.items.length > 0 ? (
          <DataTable
            caption={t("tab.family")}
            rows={state.data.items}
            rowKey={(m) => m.linkId}
            columns={[
              {
                key: "name",
                header: t("list.col.name"),
                render: (m) => (
                  <Link className="cb-row-link" to={`${basePath}/${m.patientId}`}>
                    {m.fullName}
                  </Link>
                ),
              },
              {
                key: "code",
                header: t("list.col.patientId"),
                render: (m) => <span className="cb-mono">{m.patientCode}</span>,
              },
              { key: "age", header: t("list.col.age"), render: (m) => m.age },
              {
                key: "relationship",
                header: t("family.relationship"),
                render: (m) => t(`relationship.${m.relationship}`),
              },
              {
                key: "role",
                header: t("family.representation"),
                render: (m) => <Badge tone="info">{t(`representation.${m.representation}`)}</Badge>,
              },
              {
                key: "actions",
                header: t("list.col.actions"),
                render: (m) => (
                  <span className="cb-inline">
                    <Link to={`${basePath}/${m.patientId}`}>{t("list.view")}</Link>
                    <Button variant="ghost" onClick={() => void end(m.linkId)}>
                      {t("family.end")}
                    </Button>
                  </span>
                ),
              },
            ]}
          />
        ) : null}
      </CardBody>
      {isSelf ? (
        <>
          <InvitationsSection
            patientId={patient.id}
            refreshKey={version}
            onChanged={() => {
              reload();
              setVersion((v) => v + 1);
            }}
          />
          <RepresentativesSection patientId={patient.id} refreshKey={version} />
        </>
      ) : null}
      <InviteAdultDialog
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        patientId={patient.id}
        onSent={() => setVersion((v) => v + 1)}
      />
      <AddMemberDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        patientId={patient.id}
        onAdded={reload}
      />
    </Card>
  );
}

function AddMemberDialog({
  open,
  onClose,
  patientId,
  onAdded,
}: {
  open: boolean;
  onClose(): void;
  patientId: string;
  onAdded(): void;
}) {
  const { t, locale } = useI18n();
  const { api } = useAuth();
  const blank = {
    firstName: "",
    lastName: "",
    dateOfBirth: "",
    gender: "",
    relationship: "son",
    language: String(locale),
  };
  const [f, setF] = useState(blank);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isAdult =
    f.dateOfBirth !== "" &&
    (Date.now() - new Date(f.dateOfBirth).getTime()) / (365.25 * 86_400_000) >= 18;
  const set = (patch: Partial<typeof blank>) => setF((c) => ({ ...c, ...patch }));

  const add = async () => {
    const body = {
      relationship: f.relationship,
      member: {
        firstName: f.firstName.trim(),
        lastName: f.lastName.trim(),
        dateOfBirth: f.dateOfBirth,
        gender: f.gender,
        preferredLanguage: f.language,
      },
    };
    const parsed = AddFamilyMemberSchema.safeParse(body);
    if (!parsed.success) return setError(t("error.validation"));
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.addFamilyMember, { params: { patientId }, body: parsed.data });
      setF(blank);
      onAdded();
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
      title={t("family.add")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            loading={busy}
            disabled={!f.firstName || !f.lastName || !f.dateOfBirth || !f.gender || isAdult}
            onClick={() => void add()}
          >
            {t("common.save")}
          </Button>
        </>
      }
    >
      <Alert tone="info">{t("family.separateRecord")}</Alert>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <div className="cb-form-grid">
        <TextField
          label={t("patient.field.firstName")}
          value={f.firstName}
          onChange={(e) => set({ firstName: e.target.value })}
        />
        <TextField
          label={t("patient.field.lastName")}
          value={f.lastName}
          onChange={(e) => set({ lastName: e.target.value })}
        />
        <TextField
          label={t("patient.field.dateOfBirth")}
          type="date"
          max={todayIso()}
          value={f.dateOfBirth}
          onChange={(e) => set({ dateOfBirth: e.target.value })}
        />
        <Select
          label={t("patient.field.gender")}
          value={f.gender}
          onChange={(e) => set({ gender: e.target.value })}
        >
          <option value="" disabled>
            {t("form.choose")}
          </option>
          {GENDERS.map((g) => (
            <option key={g} value={g}>
              {t(`gender.${g}`)}
            </option>
          ))}
        </Select>
        <Select
          label={t("family.relationship")}
          value={f.relationship}
          onChange={(e) => set({ relationship: e.target.value })}
        >
          {FAMILY_RELATIONSHIPS.map((r) => (
            <option key={r} value={r}>
              {t(`relationship.${r}`)}
            </option>
          ))}
        </Select>
        <Select
          label={t("patient.field.preferredLanguage")}
          value={f.language}
          onChange={(e) => set({ language: e.target.value })}
        >
          {LANGUAGES.map(([code, name]) => (
            <option key={code} value={code} lang={code}>
              {name}
            </option>
          ))}
        </Select>
      </div>
      {f.dateOfBirth ? (
        <p className="cb-muted">{isAdult ? t("family.adultMustInvite") : t("family.minorNote")}</p>
      ) : null}
    </Dialog>
  );
}
