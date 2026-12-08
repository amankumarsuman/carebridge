import {
  PatientUpdateSchema,
  apiRoutes,
  type IdentifierType,
  type PatientUpdate,
} from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { ApiClientError, useAuth } from "@carebridge/portal-kit";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  DescriptionList,
  Dialog,
  Drawer,
  Select,
  TextField,
} from "@carebridge/ui";
import { useState } from "react";
import { DemographicsFields } from "../DemographicsFields";
import { errorMessageKey, invalidPaths } from "../errors";
import { formFromPatient, toDemographics, type DemographicsForm } from "../form";
import type { PatientTabProps } from "../PatientDetailPage";

const GROUPS: Record<string, (keyof DemographicsForm)[]> = {
  firstName: ["firstName"],
  middleName: ["middleName"],
  lastName: ["lastName"],
  dateOfBirth: ["dateOfBirth"],
  gender: ["gender"],
  bloodGroup: ["bloodGroup"],
  alternateMobile: ["alternateMobile"],
  email: ["email"],
  preferredLanguage: ["preferredLanguage"],
  address: ["line1", "line2", "city", "district", "state", "country", "postalCode"],
  emergencyContact: ["emName", "emPhone", "emRelationship"],
};

const IDENTIFIER_TYPES: IdentifierType[] = [
  "abha_id",
  "abha_address",
  "passport",
  "national_id",
  "previous_record",
];

export function PersonalTab({
  patient,
  reload,
  startEditing,
}: PatientTabProps & { startEditing: boolean }) {
  const { t, formatDate } = useI18n();
  const { api } = useAuth();
  const [editing, setEditing] = useState(startEditing && patient.access.canEdit);
  const [form, setForm] = useState<DemographicsForm>(() => formFromPatient(patient));
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const editable = new Set(patient.access.editableFields);
  const unlocked = new Set(
    Object.entries(GROUPS)
      .filter(([field]) => editable.has(field))
      .flatMap(([, keys]) => keys),
  );
  const locked = new Set(
    (Object.keys(form) as (keyof DemographicsForm)[]).filter((key) => !unlocked.has(key)),
  );

  const open = () => {
    setForm(formFromPatient(patient));
    setInvalid(new Set());
    setError(null);
    setStale(false);
    setEditing(true);
  };

  const save = async () => {
    const original = formFromPatient(patient);
    const full = toDemographics(form);
    const body: Record<string, unknown> = { expectedUpdatedAt: patient.updatedAt };
    for (const [field, keys] of Object.entries(GROUPS)) {
      if (!editable.has(field) || keys.every((k) => form[k] === original[k])) continue;
      if (field === "address") body["address"] = full.address;
      else if (field === "emergencyContact")
        body["emergencyContact"] = full.emergencyContact ?? null;
      else if (["middleName", "bloodGroup", "alternateMobile", "email"].includes(field))
        body[field] = form[keys[0] as keyof DemographicsForm].trim() || null;
      else body[field] = form[keys[0] as keyof DemographicsForm].trim();
    }
    if (Object.keys(body).length === 1) {
      setEditing(false);
      return;
    }
    const parsed = PatientUpdateSchema.safeParse(body);
    if (!parsed.success) {
      setInvalid(
        new Set(
          parsed.error.issues.map((i) =>
            i.path[0] === "address" || i.path[0] === "emergencyContact"
              ? i.path.join(".")
              : String(i.path[0]),
          ),
        ),
      );
      setError(t("error.validation"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.updatePatient, {
        params: { patientId: patient.id },
        body: parsed.data as PatientUpdate,
      });
      setEditing(false);
      reload();
    } catch (e) {
      setStale(e instanceof ApiClientError && e.code === "conflict");
      setInvalid(invalidPaths(e));
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  const removeIdentifier = async (id: string) => {
    try {
      await api.call(apiRoutes.removeIdentifier, {
        params: { patientId: patient.id, identifierId: id },
      });
      reload();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    }
  };

  return (
    <>
      <Card>
        <CardHeader>{t("patient.section.personal")}</CardHeader>
        <CardBody>
          <DescriptionList
            items={[
              { label: t("patient.field.firstName"), value: patient.firstName },
              { label: t("patient.field.middleName"), value: patient.middleName },
              { label: t("patient.field.lastName"), value: patient.lastName },
              { label: t("patient.field.fullName"), value: patient.fullName },
              {
                label: t("patient.field.dateOfBirth"),
                value: formatDate(patient.dateOfBirth, { dateStyle: "long" }),
              },
              { label: t("patient.field.age"), value: patient.age },
              { label: t("patient.field.gender"), value: t(`gender.${patient.gender}`) },
              { label: t("patient.field.bloodGroup"), value: patient.bloodGroup },
              { label: t("patient.field.preferredLanguage"), value: patient.preferredLanguage },
              {
                label: t("patient.field.mobile"),
                value: patient.mobile ? <span dir="ltr">{patient.mobile}</span> : null,
              },
              {
                label: t("patient.field.alternateMobile"),
                value: patient.alternateMobile ? (
                  <span dir="ltr">{patient.alternateMobile}</span>
                ) : null,
              },
              { label: t("patient.field.email"), value: patient.email },
              {
                label: t("overview.address"),
                value: patient.address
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
                  : null,
              },
              {
                label: t("patient.section.emergency"),
                value: patient.emergencyContact
                  ? `${patient.emergencyContact.name} (${patient.emergencyContact.relationship}) ${patient.emergencyContact.phone}`
                  : null,
              },
            ]}
          />
          {patient.access.canEdit ? (
            <div className="cb-actions" style={{ marginBlockStart: "1rem" }}>
              <Button onClick={open}>{t("personal.edit")}</Button>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>{t("patient.section.identifiers")}</CardHeader>
        <CardBody>
          <p className="cb-field__hint">{t("register.noAadhaar")}</p>
          {patient.identifiers.length === 0 ? (
            <p className="cb-muted">{t("personal.identifiers.none")}</p>
          ) : null}
          <ul className="cb-list">
            {patient.identifiers.map((i) => (
              <li key={i.id} className="cb-list__item">
                <div className="cb-inline">
                  <strong>{t(`identifier.${i.type}`)}</strong>
                  <span className="cb-mono" dir="ltr">
                    {i.value}
                  </span>
                  {i.issuer ? <Badge>{i.issuer}</Badge> : null}
                  {patient.access.canEdit ? (
                    <Button variant="ghost" onClick={() => void removeIdentifier(i.id)}>
                      {t("common.remove")}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {patient.access.canEdit ? (
            <div className="cb-actions" style={{ marginBlockStart: "1rem" }}>
              <Button variant="secondary" onClick={() => setAddOpen(true)}>
                {t("personal.identifiers.add")}
              </Button>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Drawer
        open={editing}
        onClose={() => setEditing(false)}
        title={t("personal.edit")}
        closeLabel={t("common.close")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              {t("common.cancel")}
            </Button>
            {stale ? (
              <Button
                onClick={() => {
                  setEditing(false);
                  reload();
                }}
              >
                {t("common.reload")}
              </Button>
            ) : (
              <Button loading={busy} onClick={() => void save()}>
                {t("common.save")}
              </Button>
            )}
          </>
        }
      >
        {patient.access.level === "self" ? (
          <Alert tone="info">{t("personal.selfLimit")}</Alert>
        ) : null}
        {error ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : null}
        <DemographicsFields
          form={form}
          onChange={(p) => setForm({ ...form, ...p })}
          invalid={invalid}
          locked={locked}
        />
      </Drawer>

      <AddIdentifierDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        patientId={patient.id}
        onAdded={reload}
      />
    </>
  );
}

function AddIdentifierDialog({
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
  const { t } = useI18n();
  const { api } = useAuth();
  const [type, setType] = useState<IdentifierType>("abha_id");
  const [value, setValue] = useState("");
  const [issuer, setIssuer] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isAbha = type.startsWith("abha_");

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.addIdentifier, {
        params: { patientId },
        body: {
          type,
          value: value.trim(),
          ...(issuer.trim() ? { issuer: issuer.trim() } : {}),
          ...(isAbha ? { consentConfirmed: consent } : {}),
        },
      });
      setValue("");
      setIssuer("");
      setConsent(false);
      onAdded();
      onClose();
    } catch (e) {
      setError(
        e instanceof ApiClientError && e.details?.some((d) => /Aadhaar/i.test(d.message))
          ? t("identifier.aadhaarRefused")
          : t(errorMessageKey(e)),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("personal.identifiers.add")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            loading={busy}
            disabled={!value.trim() || (isAbha && !consent)}
            onClick={() => void add()}
          >
            {t("common.save")}
          </Button>
        </>
      }
    >
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <Select
        label={t("identifier.type")}
        value={type}
        onChange={(e) => setType(e.target.value as IdentifierType)}
      >
        {IDENTIFIER_TYPES.map((x) => (
          <option key={x} value={x}>
            {t(`identifier.${x}`)}
          </option>
        ))}
      </Select>
      <TextField
        label={t("identifier.value")}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        autoComplete="off"
      />
      {!isAbha ? (
        <TextField
          label={t("identifier.issuer")}
          value={issuer}
          onChange={(e) => setIssuer(e.target.value)}
        />
      ) : null}
      {isAbha ? (
        <Checkbox
          label={t("register.abhaConsent")}
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
      ) : null}
      <p className="cb-field__hint">{t("register.noAadhaar")}</p>
    </Dialog>
  );
}
