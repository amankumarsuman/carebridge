import { LoginRequestSchema, type Portal } from "@carebridge/contracts";
import type { MessageKey } from "@carebridge/i18n";
import { useI18n } from "@carebridge/i18n/react";
import { Alert, Button, Icon, TextField } from "@carebridge/ui";
import { useState, type FormEvent } from "react";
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
  const { status, login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
        </form>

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
