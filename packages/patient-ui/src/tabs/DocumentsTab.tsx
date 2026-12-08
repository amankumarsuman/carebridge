import {
  DOCUMENT_KINDS,
  DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_BYTES,
  apiRoutes,
  type PatientDocument,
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
import { useRef, useState } from "react";
import { errorMessageKey, isConflict } from "../errors";
import { useLoad } from "../hooks";
import type { PatientTabProps } from "../PatientDetailPage";

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function DocumentsTab({ patient }: PatientTabProps) {
  const { t, formatDate } = useI18n();
  const { api, session } = useAuth();
  const allowed = patient.access.canViewClinical;
  const canUpload = patient.access.canWriteClinical;
  const { state, reload } = useLoad(
    () =>
      allowed
        ? api.call(apiRoutes.listDocuments, { params: { patientId: patient.id } })
        : Promise.resolve({ items: [] }),
    [api, patient.id, allowed],
  );
  const [uploadOpen, setUploadOpen] = useState(false);
  const [renaming, setRenaming] = useState<PatientDocument | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!allowed) {
    return (
      <Card>
        <EmptyState icon="shield" title={t("restricted.title")}>
          {t("restricted.body")}
        </EmptyState>
      </Card>
    );
  }

  const download = async (doc: PatientDocument) => {
    setError(null);
    try {
      const { blob, fileName } = await api.download(apiRoutes.downloadDocument, {
        patientId: patient.id,
        documentId: doc.id,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(t(errorMessageKey(e)));
    }
  };
  const remove = async (doc: PatientDocument) => {
    setError(null);
    try {
      await api.call(apiRoutes.removeDocument, {
        params: { patientId: patient.id, documentId: doc.id },
        query: { expectedUpdatedAt: doc.updatedAt },
      });
      reload();
    } catch (e) {
      setError(t(isConflict(e) ? "documents.changed" : errorMessageKey(e)));
      if (isConflict(e)) reload();
    }
  };

  return (
    <Card>
      <CardHeader>{t("tab.documents")}</CardHeader>
      <CardBody flush>
        <div style={{ padding: "1rem 1.5rem" }} className="cb-inline">
          <p className="cb-muted" style={{ flex: 1 }}>
            {t("documents.help")}
          </p>
          {canUpload ? (
            <Button onClick={() => setUploadOpen(true)}>{t("documents.upload")}</Button>
          ) : null}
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
          <EmptyState icon="file" title={t("documents.empty.title")}>
            {t("documents.empty.body")}
          </EmptyState>
        ) : null}
        {state.status === "ready" && state.data.items.length > 0 ? (
          <DataTable
            caption={t("tab.documents")}
            rows={state.data.items}
            rowKey={(d) => d.id}
            columns={[
              {
                key: "title",
                header: t("documents.col.title"),
                render: (d) => <strong>{d.title}</strong>,
              },
              {
                key: "kind",
                header: t("documents.col.kind"),
                render: (d) => <Badge>{t(`docKind.${d.kind}`)}</Badge>,
              },
              {
                key: "origin",
                header: t("documents.col.origin"),
                render: (d) => d.originOrganizationName ?? t("documents.byPatient"),
              },
              {
                key: "by",
                header: t("documents.col.by"),
                render: (d) =>
                  `${d.uploadedByName} · ${formatDate(d.uploadedAt, { dateStyle: "medium" })}`,
              },
              {
                key: "size",
                header: t("documents.col.size"),
                render: (d) => formatSize(d.sizeBytes),
              },
              {
                key: "scan",
                header: t("documents.col.scan"),
                render: (d) => (
                  <Badge tone={d.scanStatus === "clean" ? "success" : "neutral"}>
                    {t(`documents.scan.${d.scanStatus}`)}
                  </Badge>
                ),
              },
              {
                key: "actions",
                pin: "end",
                header: t("list.col.actions"),
                render: (d) => (
                  <span className="cb-inline">
                    <Button variant="secondary" onClick={() => void download(d)}>
                      {t("documents.download")}
                    </Button>
                    {patient.access.level === "self" ||
                    d.uploadedByName === session?.user.fullName ? (
                      <>
                        <Button variant="ghost" onClick={() => setRenaming(d)}>
                          {t("documents.rename")}
                        </Button>
                        <Button variant="ghost" onClick={() => void remove(d)}>
                          {t("common.remove")}
                        </Button>
                      </>
                    ) : null}
                  </span>
                ),
              },
            ]}
          />
        ) : null}
      </CardBody>
      <UploadDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        patientId={patient.id}
        onUploaded={reload}
      />
      <RenameDialog
        doc={renaming}
        patientId={patient.id}
        onClose={() => setRenaming(null)}
        onDone={() => {
          setRenaming(null);
          reload();
        }}
        onConflict={() => {
          setRenaming(null);
          setError(t("documents.changed"));
          reload();
        }}
      />
    </Card>
  );
}

function UploadDialog({
  open,
  onClose,
  patientId,
  onUploaded,
}: {
  open: boolean;
  onClose(): void;
  patientId: string;
  onUploaded(): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<(typeof DOCUMENT_KINDS)[number]>("medical_report");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = (selected: File | null) => {
    setError(null);
    if (selected && selected.size > MAX_DOCUMENT_BYTES) return setError(t("documents.tooLarge"));
    if (selected && !(DOCUMENT_MIME_TYPES as readonly string[]).includes(selected.type))
      return setError(t("documents.badType"));
    setFile(selected);
    if (selected && !title) setTitle(selected.name.replace(/\.[^.]+$/, ""));
  };

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      // Fields first: the server reads them before the file stream.
      form.set("kind", kind);
      form.set("title", title.trim());
      form.set("file", file);
      await api.upload(apiRoutes.uploadDocument, { patientId }, form);
      setFile(null);
      setTitle("");
      onUploaded();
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
      title={t("documents.upload")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={!file || !title.trim()} onClick={() => void upload()}>
            {t("documents.upload")}
          </Button>
        </>
      }
    >
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <div className="cb-field">
        <label className="cb-field__label" htmlFor="doc-file">
          {t("documents.file")}
        </label>
        <input
          id="doc-file"
          ref={fileRef}
          type="file"
          accept={DOCUMENT_MIME_TYPES.join(",")}
          onChange={(e) => pick(e.target.files?.[0] ?? null)}
        />
        <p className="cb-field__hint">{t("documents.fileHint")}</p>
      </div>
      <TextField
        label={t("documents.col.title")}
        value={title}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Select
        label={t("documents.col.kind")}
        value={kind}
        onChange={(e) => setKind(e.target.value as typeof kind)}
      >
        {DOCUMENT_KINDS.map((k) => (
          <option key={k} value={k}>
            {t(`docKind.${k}`)}
          </option>
        ))}
      </Select>
    </Dialog>
  );
}

function RenameDialog({
  doc,
  patientId,
  onClose,
  onDone,
  onConflict,
}: {
  doc: PatientDocument | null;
  patientId: string;
  onClose(): void;
  onDone(): void;
  onConflict(): void;
}) {
  const { t } = useI18n();
  const { api } = useAuth();
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  // Start from the current title each time a different document is opened.
  if (doc && doc.id !== shown) {
    setShown(doc.id);
    setTitle(doc.title);
    setError(null);
  }
  if (!doc && shown) setShown(null);

  const save = async () => {
    if (!doc) return;
    setBusy(true);
    setError(null);
    try {
      await api.call(apiRoutes.updateDocument, {
        params: { patientId, documentId: doc.id },
        body: { title: title.trim(), expectedUpdatedAt: doc.updatedAt },
      });
      onDone();
    } catch (e) {
      if (isConflict(e)) onConflict();
      else setError(t(errorMessageKey(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={doc !== null}
      onClose={onClose}
      title={t("documents.rename")}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={!title.trim()} onClick={() => void save()}>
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
      <TextField
        label={t("documents.col.title")}
        value={title}
        maxLength={120}
        onChange={(e) => setTitle(e.target.value)}
      />
    </Dialog>
  );
}
