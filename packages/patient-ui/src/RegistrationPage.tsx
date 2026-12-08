import {
  PatientRegistrationSchema,
  apiRoutes,
  type DuplicateMatch,
  type IdentifierInput,
  type PatientRegistration,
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
  Dialog,
  PageHeader,
  Select,
  Textarea,
  TextField,
} from "@carebridge/ui";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { DemographicsFields } from "./DemographicsFields";
import { errorMessageKey, invalidPaths, isConflict } from "./errors";
import { emptyForm, toDemographics, todayIso, type DemographicsForm } from "./form";
import { useLoad } from "./hooks";
import { LinkPatientDialog } from "./LinkPatientDialog";

export function MatchList({
  matches,
  onLink,
  basePath,
}: {
  matches: readonly DuplicateMatch[];
  onLink(match: DuplicateMatch): void;
  basePath: string;
}) {
  const { t } = useI18n();
  return (
    <ul className="cb-list" aria-label={t("register.matches")}>
      {matches.map((m) => (
        <li key={m.patientId} className="cb-list__item">
          <div className="cb-inline">
            <strong className="cb-mono">{m.patientCode}</strong>
            <Badge tone={m.confidence === "high" ? "danger" : "warning"}>
              {t(`match.${m.confidence}`)}
            </Badge>
            {m.alreadyAssociated ? <Badge tone="info">{t("match.alreadyHere")}</Badge> : null}
          </div>
          <span>
            {m.maskedName} · {t("match.born", { year: m.birthYear })}
            {m.maskedMobile ? <span dir="ltr"> · {m.maskedMobile}</span> : null}
          </span>
          <span className="cb-list__meta">
            {t("match.because", {
              reasons: m.reasons.map((r) => t(`match.reason.${r}`)).join(", "),
            })}
          </span>
          <div className="cb-actions">
            {m.alreadyAssociated ? (
              <Link to={`${basePath}/${m.patientId}`}>{t("match.open")}</Link>
            ) : (
              <Button variant="secondary" onClick={() => onLink(m)}>
                {t("match.link")}
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function LookupPanel({
  basePath,
  onLink,
}: {
  basePath: string;
  onLink(match: DuplicateMatch): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const [code, setCode] = useState("");
  const [mobile, setMobile] = useState("");
  const [dob, setDob] = useState("");
  const [matches, setMatches] = useState<DuplicateMatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const query = code.trim() ? { code: code.trim() } : { mobile, dateOfBirth: dob };
      setMatches((await api.call(apiRoutes.lookupPatient, { query })).matches);
    } catch (e) {
      setMatches(null);
      setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>{t("register.find.title")}</CardHeader>
      <CardBody>
        <form className="cb-form-section" onSubmit={(e) => void search(e)}>
          <p className="cb-muted">{t("register.find.help")}</p>
          <div className="cb-form-grid">
            <TextField
              label={t("patient.field.patientId")}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="PAT-2026-000001"
            />
            <TextField
              label={t("patient.field.mobile")}
              type="tel"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder="+919876543210"
              disabled={Boolean(code.trim())}
            />
            <TextField
              label={t("patient.field.dateOfBirth")}
              type="date"
              value={dob}
              max={todayIso()}
              onChange={(e) => setDob(e.target.value)}
              disabled={Boolean(code.trim())}
            />
          </div>
          <div className="cb-actions">
            <Button
              type="submit"
              variant="secondary"
              loading={busy}
              disabled={!code.trim() && !(mobile && dob)}
            >
              {t("register.find.search")}
            </Button>
          </div>
          {error ? (
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
          ) : null}
          {matches && matches.length === 0 ? (
            <Alert tone="info">{t("register.find.none")}</Alert>
          ) : null}
          {matches && matches.length > 0 ? (
            <MatchList matches={matches} onLink={onLink} basePath={basePath} />
          ) : null}
        </form>
      </CardBody>
    </Card>
  );
}

/** Staff-assisted registration: look up first, warn on possible duplicates, then create with an organization MRN. */
export function RegistrationPage({ basePath = "/patients" }: { basePath?: string }) {
  const { t } = useI18n();
  const { api, session, can } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState<DemographicsForm>(emptyForm());
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());
  const [otp, setOtp] = useState<{ challengeId: string; code: string } | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [abha, setAbha] = useState({ value: "", consent: false });
  const [physician, setPhysician] = useState("");
  const [notice, setNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [matches, setMatches] = useState<DuplicateMatch[] | null>(null);
  const [differentReason, setDifferentReason] = useState("");
  const [linking, setLinking] = useState<DuplicateMatch | null>(null);

  const providers = useLoad(
    () =>
      session
        ? api.call(apiRoutes.listOrganizationProviders, {
            params: { organizationId: session.activeOrganizationId },
          })
        : Promise.resolve({ items: [] }),
    [api, session?.activeOrganizationId],
  );

  const patch = (changes: Partial<DemographicsForm>) => {
    setForm((current) => ({ ...current, ...changes }));
    if ("mobile" in changes) setOtp(null); // a verified code belongs to one number
  };

  const buildBody = (duplicateReason?: string): unknown => {
    const identifiers: IdentifierInput[] = abha.value.trim()
      ? [
          {
            type: abha.value.includes("@") ? "abha_address" : "abha_id",
            value: abha.value.trim(),
            consentConfirmed: abha.consent,
          },
        ]
      : [];
    return {
      ...toDemographics(form),
      ...(identifiers.length ? { identifiers } : {}),
      privacyNoticeAcknowledged: notice,
      ...(otp?.code
        ? { mobileVerification: { challengeId: otp.challengeId, code: otp.code } }
        : {}),
      ...(physician ? { assignedPhysicianUserId: physician } : {}),
      ...(duplicateReason
        ? { duplicateReview: { confirmedDistinct: true, reason: duplicateReason } }
        : {}),
    };
  };

  const sendCode = async () => {
    setOtpBusy(true);
    setError(null);
    try {
      const res = await api.call(apiRoutes.requestStaffOtp, { body: { mobile: form.mobile } });
      setOtp({ challengeId: res.challengeId, code: "" });
    } catch (e) {
      setError(t(errorMessageKey(e)));
    } finally {
      setOtpBusy(false);
    }
  };

  const create = async (duplicateReason?: string) => {
    const body = buildBody(duplicateReason);
    const parsed = PatientRegistrationSchema.safeParse(body);
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((i) => i.path.join("."))));
      setError(t("error.validation"));
      return;
    }
    setBusy(true);
    setError(null);
    setInvalid(new Set());
    try {
      const created = await api.call(apiRoutes.registerPatient, {
        body: parsed.data as PatientRegistration,
      });
      navigate(`${basePath}/${created.id}`);
    } catch (e) {
      if (
        isConflict(e) &&
        e instanceof ApiClientError &&
        e.details?.some((d) => d.path === "duplicateReview")
      ) {
        await showMatches();
      } else {
        setInvalid(invalidPaths(e));
        setError(t(errorMessageKey(e)));
      }
    } finally {
      setBusy(false);
    }
  };

  async function showMatches() {
    const found = await api.call(apiRoutes.checkDuplicates, {
      body: {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        dateOfBirth: form.dateOfBirth,
        ...(form.mobile ? { mobile: form.mobile } : {}),
      },
    });
    setMatches(found.matches);
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = PatientRegistrationSchema.safeParse(buildBody());
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((i) => i.path.join("."))));
      setError(t("error.validation"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Always ask first: a possible duplicate must be reviewed by a person before a new record exists.
      const found = await api.call(apiRoutes.checkDuplicates, {
        body: {
          firstName: parsed.data.firstName,
          lastName: parsed.data.lastName,
          dateOfBirth: parsed.data.dateOfBirth,
          mobile: parsed.data.mobile,
          ...(parsed.data.identifiers ? { identifiers: parsed.data.identifiers } : {}),
        },
      });
      if (found.matches.length > 0) {
        setMatches(found.matches);
        return;
      }
    } catch (e) {
      setError(t(errorMessageKey(e)));
      return;
    } finally {
      setBusy(false);
    }
    await create();
  };

  return (
    <div className="cb-page">
      <PageHeader
        title={t("register.title")}
        description={t("register.description")}
        actions={<Link to={basePath}>{t("register.back")}</Link>}
      />
      <LookupPanel basePath={basePath} onLink={setLinking} />

      <Card>
        <CardHeader>{t("register.new.title")}</CardHeader>
        <CardBody>
          <form className="cb-stack" onSubmit={(e) => void submit(e)} noValidate>
            {error ? (
              <Alert tone="danger" role="alert">
                {error}
              </Alert>
            ) : null}
            <DemographicsFields
              form={form}
              onChange={patch}
              invalid={invalid}
              mobileSlot={
                <div className="cb-span-all">
                  <div className="cb-form-grid">
                    <TextField
                      label={t("patient.field.mobile")}
                      type="tel"
                      required
                      autoComplete="off"
                      placeholder="+919876543210"
                      value={form.mobile}
                      onChange={(e) => patch({ mobile: e.target.value })}
                      error={invalid.has("mobile") ? t("form.fieldInvalid") : undefined}
                    />
                    <div className="cb-field">
                      <span className="cb-field__label">{t("register.verifyMobile")}</span>
                      {otp ? (
                        <TextField
                          label={t("link.code")}
                          value={otp.code}
                          inputMode="numeric"
                          maxLength={6}
                          onChange={(e) =>
                            setOtp({ ...otp, code: e.target.value.replace(/\D/g, "") })
                          }
                        />
                      ) : (
                        <Button
                          variant="secondary"
                          loading={otpBusy}
                          disabled={!form.mobile}
                          onClick={() => void sendCode()}
                        >
                          {t("link.sendCode")}
                        </Button>
                      )}
                      <p className="cb-field__hint">{t("register.verifyHint")}</p>
                    </div>
                  </div>
                </div>
              }
            />

            <fieldset className="cb-form-section">
              <legend>{t("register.section.identity")}</legend>
              <div className="cb-form-grid">
                <TextField
                  label={t("register.abha")}
                  value={abha.value}
                  onChange={(e) => setAbha({ ...abha, value: e.target.value })}
                  placeholder="91-1234-5678-9012"
                />
                {providers.state.status === "ready" &&
                providers.state.data.items.length > 0 &&
                can("patient:register") ? (
                  <Select
                    label={t("register.assignPhysician")}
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
              </div>
              {abha.value.trim() ? (
                <Checkbox
                  label={t("register.abhaConsent")}
                  checked={abha.consent}
                  onChange={(e) => setAbha({ ...abha, consent: e.target.checked })}
                  error={
                    invalid.has("identifiers.0.consentConfirmed")
                      ? t("form.fieldInvalid")
                      : undefined
                  }
                />
              ) : null}
              <p className="cb-field__hint">{t("register.noAadhaar")}</p>
            </fieldset>

            <Checkbox
              label={t("register.notice")}
              checked={notice}
              onChange={(e) => setNotice(e.target.checked)}
              error={invalid.has("privacyNoticeAcknowledged") ? t("form.fieldInvalid") : undefined}
            />
            <div className="cb-actions">
              <Button type="submit" loading={busy}>
                {t("register.submit")}
              </Button>
              <Link className="cb-btn cb-btn--secondary" to={basePath}>
                {t("common.cancel")}
              </Link>
            </div>
          </form>
        </CardBody>
      </Card>

      <Dialog
        open={matches !== null}
        onClose={() => setMatches(null)}
        title={t("register.duplicates.title")}
        closeLabel={t("common.close")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMatches(null)}>
              {t("register.duplicates.back")}
            </Button>
            <Button
              disabled={differentReason.trim().length < 10}
              loading={busy}
              onClick={() => {
                setMatches(null);
                void create(differentReason.trim());
              }}
            >
              {t("register.duplicates.different")}
            </Button>
          </>
        }
      >
        <Alert tone="warning">{t("register.duplicates.body")}</Alert>
        {matches ? (
          <MatchList
            matches={matches}
            basePath={basePath}
            onLink={(m) => {
              setMatches(null);
              setLinking(m);
            }}
          />
        ) : null}
        <Textarea
          label={t("register.duplicates.reason")}
          value={differentReason}
          onChange={(e) => setDifferentReason(e.target.value)}
          maxLength={500}
        />
      </Dialog>

      <LinkPatientDialog
        match={linking}
        onClose={() => setLinking(null)}
        onLinked={(id) => navigate(`${basePath}/${id}`)}
      />
    </div>
  );
}
