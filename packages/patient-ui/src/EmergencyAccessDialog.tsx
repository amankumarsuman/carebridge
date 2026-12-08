import { apiRoutes } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { useAuth } from "@carebridge/portal-kit";
import { Alert, Button, Dialog, Textarea, TextField } from "@carebridge/ui";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { errorMessageKey } from "./errors";

/** Break-glass: time-limited, read-only access to a record without prior association. Always audited and alerted. */
export function EmergencyAccessDialog({
  open,
  onClose,
  basePath,
}: {
  open: boolean;
  onClose(): void;
  basePath: string;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [justification, setJustification] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const found = await api.call(apiRoutes.lookupPatient, { query: { code: code.trim() } });
      const match = found.matches[0];
      if (!match) {
        setError(t("emergency.notFound"));
        return;
      }
      await api.call(apiRoutes.breakGlass, {
        params: { patientId: match.patientId },
        body: {
          justification: justification.trim(),
          ...(password ? { password } : {}),
        },
      });
      onClose();
      navigate(`${basePath}/${match.patientId}`);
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
      title={t("emergency.title")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            loading={busy}
            disabled={!code.trim() || justification.trim().length < 20}
            onClick={() => void submit()}
          >
            {t("emergency.confirm")}
          </Button>
        </>
      }
    >
      <Alert tone="warning">{t("emergency.warning")}</Alert>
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
      <Textarea
        label={t("emergency.justification")}
        value={justification}
        onChange={(e) => setJustification(e.target.value)}
        minLength={20}
        maxLength={1000}
      />
      <TextField
        label={t("emergency.password")}
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="current-password"
      />
      <p className="cb-field__hint">{t("emergency.passwordHint")}</p>
      <p className="cb-field__hint">{t("emergency.hint")}</p>
    </Dialog>
  );
}
