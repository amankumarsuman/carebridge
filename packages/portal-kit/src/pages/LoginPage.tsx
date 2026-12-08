import {
  LoginRequestSchema,
  OtpLoginRequestSchema,
  apiRoutes,
  type Portal,
} from "@carebridge/contracts";
import type { MessageKey } from "@carebridge/i18n";
import { useI18n } from "@carebridge/i18n/react";
import { Alert, Button, Icon, TextField } from "@carebridge/ui";
import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { ApiClientError } from "../api/client";
import { useAuth } from "../auth/AuthProvider";
import { LanguageSelect } from "../layout/LanguageSelect";

const ERROR_KEYS: Record<string, MessageKey> = {
  invalid_credentials: "auth.error.invalidCredentials",
  portal_access_denied: "auth.error.portalDenied",
  rate_limited: "auth.error.rateLimited",
  network_error: "auth.error.network",
};

export function LoginPage({
  portal,
  demoAccountEmails,
  registrationPath,
}: {
  portal: Portal;
  registrationPath?: string | undefined;
  /** Shown only when the app runs with demo data. */
  demoAccountEmails?: readonly string[] | undefined;
}) {
  const { t } = useI18n();
  const { status, login, api } = useAuth();
  const [otpAvailable, setOtpAvailable] = useState(false);
  const [mode, setMode] = useState<"password" | "otp">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // Mobile-code sign-in is offered to patients only, and only when the server has it switched on.
    if (portal !== "patient") return;
    let cancelled = false;
    api.call(apiRoutes.authMethods, {}).then(
      (methods) => !cancelled && setOtpAvailable(methods.otp),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [api, portal]);

  if (status === "authenticated") return <Navigate to="/" replace />;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const parsed = LoginRequestSchema.safeParse({ email: email.trim(), password, portal });
    if (!parsed.success) {
      const paths = new Set(parsed.error.issues.map((issue) => issue.path[0]));
      setFieldErrors({
        ...(paths.has("email") ? { email: t("auth.error.emailInvalid") } : {}),
        ...(paths.has("password") ? { password: t("auth.error.passwordRequired") } : {}),
      });
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      await login(parsed.data.email, parsed.data.password);
    } catch (error) {
      const key = error instanceof ApiClientError ? ERROR_KEYS[error.code] : undefined;
      setFormError(t(key ?? "auth.error.generic"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="cb-auth">
      <div className="cb-auth__panel">
        <div className="cb-auth__brand">
          <span className="cb-brand-mark">
            <Icon name="heart" size={26} />
          </span>
          <h1>{t("app.name")}</h1>
          <p>{t("auth.subtitle", { portal: t(`portal.${portal}.name`) })}</p>
        </div>

        {mode === "otp" ? (
          <OtpLoginForm portal={portal} onUsePassword={() => setMode("password")} />
        ) : (
          <form className="cb-card cb-card__body cb-auth__form" onSubmit={onSubmit} noValidate>
            {formError ? (
              <Alert tone="danger" role="alert">
                {formError}
              </Alert>
            ) : null}
            <TextField
              label={t("auth.email")}
              type="email"
              name="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={fieldErrors.email}
            />
            <TextField
              label={t("auth.password")}
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={fieldErrors.password}
            />
            <Button type="submit" block loading={submitting}>
              {submitting ? t("auth.submitting") : t("auth.submit")}
            </Button>
            {otpAvailable ? (
              <Button type="button" variant="ghost" block onClick={() => setMode("otp")}>
                {t("auth.otp.use")}
              </Button>
            ) : null}
          </form>
        )}

        {demoAccountEmails?.length ? (
          <Alert tone="warning">
            {t("common.demoBanner")} {demoAccountEmails.join(", ")}
          </Alert>
        ) : null}

        {registrationPath ? (
          <p className="cb-auth__footer">
            <Link to={registrationPath}>{t("auth.createAccount")}</Link>
          </p>
        ) : null}

        <div className="cb-auth__footer">
          <LanguageSelect />
        </div>
      </div>
    </div>
  );
}

/** Mobile number, then the 6-digit code. The server answers the same way whether or not the number is known. */
function OtpLoginForm({ portal, onUsePassword }: { portal: Portal; onUsePassword(): void }) {
  const { t } = useI18n();
  const { api, adoptSession } = useAuth();
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => {
    const key = e instanceof ApiClientError ? ERROR_KEYS[e.code] : undefined;
    setError(t(key ?? "auth.otp.error"));
  };

  const request = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const parsed = OtpLoginRequestSchema.safeParse({ mobile, portal });
    if (!parsed.success) return setError(t("auth.otp.mobileInvalid"));
    setBusy(true);
    try {
      const challenge = await api.call(apiRoutes.requestOtpLogin, { body: parsed.data });
      setChallengeId(challenge.challengeId);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event: FormEvent) => {
    event.preventDefault();
    if (!challengeId) return;
    setError(null);
    setBusy(true);
    try {
      adoptSession(
        await api.call(apiRoutes.verifyOtpLogin, {
          body: { challengeId, code: code.trim(), portal },
        }),
      );
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="cb-card cb-card__body cb-auth__form"
      onSubmit={challengeId ? verify : request}
      noValidate
    >
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      {challengeId ? (
        <>
          <p className="cb-muted">{t("auth.otp.sent")}</p>
          <TextField
            label={t("auth.otp.code")}
            name="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
          <Button type="submit" block loading={busy} disabled={code.length !== 6}>
            {t("auth.otp.verify")}
          </Button>
        </>
      ) : (
        <>
          <TextField
            label={t("auth.otp.mobile")}
            name="mobile"
            type="tel"
            autoComplete="tel"
            placeholder="+91 98765 43210"
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
          />
          <Button type="submit" block loading={busy} disabled={!mobile.trim()}>
            {t("auth.otp.send")}
          </Button>
        </>
      )}
      <Button type="button" variant="ghost" block onClick={onUsePassword}>
        {t("auth.otp.usePassword")}
      </Button>
    </form>
  );
}
