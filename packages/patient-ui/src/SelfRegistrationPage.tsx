import { PRIVACY_NOTICE_VERSION, SelfRegistrationSchema, apiRoutes } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { ApiClientError, useAuth } from "@carebridge/portal-kit";
import { Alert, Button, Card, CardBody, Checkbox, Icon, TextField } from "@carebridge/ui";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { DemographicsFields } from "./DemographicsFields";
import { errorMessageKey, invalidPaths } from "./errors";
import { emptyForm, toDemographics, type DemographicsForm } from "./form";

/** Self-registration: verify the mobile with a one-time code, enter details, accept the privacy notice. */
export function SelfRegistrationPage() {
  const { t, locale } = useI18n();
  const { api, status, adoptSession } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState<DemographicsForm>(emptyForm(locale));
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState(false);
  const [different, setDifferent] = useState(false);
  const [askDifferent, setAskDifferent] = useState(false);
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === "authenticated") return <Navigate to="/" replace />;

  const sendCode = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setChallengeId(
        (await api.call(apiRoutes.requestSelfRegistrationOtp, { body: { mobile: form.mobile } }))
          .challengeId,
      );
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!challengeId) return;
    const body = {
      ...toDemographics(form),
      email: email.trim(),
      password,
      challengeId,
      code,
      noticeVersion: PRIVACY_NOTICE_VERSION,
      ...(different
        ? {
            duplicateReview: {
              confirmedDistinct: true,
              reason: "Confirmed by the patient during self-registration",
            },
          }
        : {}),
    };
    const parsed = SelfRegistrationSchema.safeParse({ ...body });
    if (!parsed.success || !notice) {
      setInvalid(
        new Set([
          ...(parsed.success ? [] : parsed.error.issues.map((i) => i.path.join("."))),
          ...(notice ? [] : ["notice"]),
        ]),
      );
      setError(t("error.validation"));
      return;
    }
    setBusy(true);
    setError(null);
    setInvalid(new Set());
    try {
      adoptSession(await api.call(apiRoutes.selfRegisterPatient, { body: parsed.data }));
      navigate("/", { replace: true });
    } catch (e) {
      if (
        e instanceof ApiClientError &&
        e.code === "conflict" &&
        e.details?.some((d) => d.path === "duplicateReview")
      ) {
        setAskDifferent(true);
        setError(t("selfRegister.maybeExists"));
      } else if (e instanceof ApiClientError && e.code === "conflict") {
        setError(t("selfRegister.blocked"));
      } else {
        setInvalid(invalidPaths(e));
        setError(t(errorMessageKey(e)));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cb-auth">
      <div className="cb-auth__panel" style={{ inlineSize: "min(100%, 44rem)" }}>
        <div className="cb-auth__brand">
          <span className="cb-brand-mark">
            <Icon name="heart" size={26} />
          </span>
          <h1>{t("selfRegister.title")}</h1>
          <p>{t("selfRegister.subtitle")}</p>
        </div>

        <Card>
          <CardBody>
            {error ? (
              <Alert tone={askDifferent ? "warning" : "danger"} role="alert">
                {error}
              </Alert>
            ) : null}

            {!challengeId ? (
              <form className="cb-stack" onSubmit={(e) => void sendCode(e)}>
                <h2>{t("selfRegister.step1")}</h2>
                <TextField
                  label={t("patient.field.mobile")}
                  type="tel"
                  required
                  placeholder="+919876543210"
                  autoComplete="tel"
                  value={form.mobile}
                  onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                />
                <p className="cb-field__hint">{t("selfRegister.otpHint")}</p>
                <Button type="submit" loading={busy} disabled={!form.mobile.trim()}>
                  {t("link.sendCode")}
                </Button>
              </form>
            ) : (
              <form className="cb-stack" onSubmit={(e) => void submit(e)} noValidate>
                <fieldset className="cb-form-section">
                  <legend>{t("selfRegister.step2")}</legend>
                  <TextField
                    label={t("link.code")}
                    value={code}
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="one-time-code"
                    required
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    error={invalid.has("code") ? t("form.fieldInvalid") : undefined}
                  />
                </fieldset>
                <DemographicsFields
                  form={form}
                  onChange={(p) => setForm({ ...form, ...p })}
                  invalid={invalid}
                  locked={new Set(["mobile"])}
                  hidden={new Set(["email"])}
                />
                <fieldset className="cb-form-section">
                  <legend>{t("selfRegister.account")}</legend>
                  <div className="cb-form-grid">
                    <TextField
                      label={t("patient.field.email")}
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      error={invalid.has("email") ? t("form.fieldInvalid") : undefined}
                    />
                    <TextField
                      label={t("auth.password")}
                      type="password"
                      required
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      error={invalid.has("password") ? t("form.fieldInvalid") : undefined}
                    />
                  </div>
                  <p className="cb-field__hint">{t("selfRegister.passwordHint")}</p>
                </fieldset>
                <Checkbox
                  label={t("selfRegister.notice")}
                  checked={notice}
                  onChange={(e) => setNotice(e.target.checked)}
                  error={invalid.has("notice") ? t("form.fieldInvalid") : undefined}
                />
                {askDifferent ? (
                  <Checkbox
                    label={t("selfRegister.different")}
                    checked={different}
                    onChange={(e) => setDifferent(e.target.checked)}
                  />
                ) : null}
                <Button type="submit" loading={busy} disabled={askDifferent && !different}>
                  {t("selfRegister.submit")}
                </Button>
              </form>
            )}
          </CardBody>
        </Card>
        <p className="cb-auth__footer">
          <Link to="/login">{t("selfRegister.haveAccount")}</Link>
        </p>
      </div>
    </div>
  );
}
