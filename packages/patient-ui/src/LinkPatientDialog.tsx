import { apiRoutes, type DuplicateMatch } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { useAuth } from "@carebridge/portal-kit";
import { Alert, Button, Checkbox, Dialog, Select, TextField } from "@carebridge/ui";
import { useState } from "react";
import { errorMessageKey } from "./errors";
import { useLoad } from "./hooks";

type Method = "otp" | "document";

/**
 * Brings an existing platform patient into this organization after verifying identity.
 * OTP to the patient's own phone is the strong path (and can start a care relationship);
 * a staff-checked ID document links the record for registration only.
 */
export function LinkPatientDialog({
  match,
  onClose,
  onLinked,
}: {
  match: DuplicateMatch | null;
  onClose(): void;
  onLinked(patientId: string): void;
}) {
  const { t } = useI18n();
  const { api, session } = useAuth();
  const [method, setMethod] = useState<Method>("otp");
  const [challenge, setChallenge] = useState<{ id: string; maskedMobile: string } | null>(null);
  const [code, setCode] = useState("");
  const [documentType, setDocumentType] = useState<
    "passport" | "national_id" | "driving_licence" | "other"
  >("national_id");
  const [checked, setChecked] = useState(false);
  const [physician, setPhysician] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const providers = useLoad(
    () =>
      session && match
        ? api.call(apiRoutes.listOrganizationProviders, {
            params: { organizationId: session.activeOrganizationId },
          })
        : Promise.resolve({ items: [] }),
    [api, session?.activeOrganizationId, match?.patientId],
  );

  const reset = () => {
    setChallenge(null);
    setCode("");
    setChecked(false);
    setError(null);
    setPhysician("");
  };
  const close = () => {
    reset();
    onClose();
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  const sendCode = () =>
    run(async () => {
      if (!match) return;
      const res = await api.call(apiRoutes.requestLinkOtp, {
        params: { patientId: match.patientId },
      });
      setChallenge({ id: res.challengeId, maskedMobile: res.maskedMobile });
    });

  const link = () =>
    run(async () => {
      if (!match) return;
      const assigned = physician ? { assignedPhysicianUserId: physician } : {};
      const verification =
        method === "otp" && challenge
          ? ({ method: "otp", challengeId: challenge.id, code } as const)
          : ({ method: "document", documentType } as const);
      await api.call(apiRoutes.linkPatient, {
        params: { patientId: match.patientId },
        body: { verification, ...(method === "otp" ? assigned : {}) },
      });
      const id = match.patientId;
      reset();
      onLinked(id);
    });

  const ready = method === "otp" ? Boolean(challenge) && /^\d{6}$/.test(code) : checked;

  return (
    <Dialog
      open={match !== null}
      onClose={close}
      title={t("link.title")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={!ready} onClick={() => void link()}>
            {t("link.confirm")}
          </Button>
        </>
      }
    >
      {match ? (
        <p>
          <strong className="cb-mono">{match.patientCode}</strong> · {match.maskedName} ·{" "}
          {match.birthYear}
        </p>
      ) : null}
      <Alert tone="info">{t("link.explain")}</Alert>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}

      <Select
        label={t("link.method")}
        value={method}
        onChange={(e) => setMethod(e.target.value as Method)}
      >
        <option value="otp">{t("link.method.otp")}</option>
        <option value="document">{t("link.method.document")}</option>
      </Select>

      {method === "otp" ? (
        <>
          {challenge ? (
            <p className="cb-muted">{t("link.codeSent", { mobile: challenge.maskedMobile })}</p>
          ) : (
            <Button variant="secondary" loading={busy} onClick={() => void sendCode()}>
              {t("link.sendCode")}
            </Button>
          )}
          {challenge ? (
            <TextField
              label={t("link.code")}
              value={code}
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          ) : null}
          {providers.state.status === "ready" && providers.state.data.items.length > 0 ? (
            <Select
              label={t("link.assignPhysician")}
              value={physician}
              onChange={(e) => setPhysician(e.target.value)}
            >
              <option value="">{t("form.notSpecified")}</option>
              {providers.state.data.items.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.fullName}
                </option>
              ))}
            </Select>
          ) : null}
        </>
      ) : (
        <>
          <Alert tone="warning">{t("link.documentWarning")}</Alert>
          <Select
            label={t("link.documentType")}
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value as typeof documentType)}
          >
            <option value="national_id">{t("identifier.national_id")}</option>
            <option value="passport">{t("identifier.passport")}</option>
            <option value="driving_licence">{t("link.drivingLicence")}</option>
            <option value="other">{t("link.otherDocument")}</option>
          </Select>
          <Checkbox
            label={t("link.documentChecked")}
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
        </>
      )}
    </Dialog>
  );
}
