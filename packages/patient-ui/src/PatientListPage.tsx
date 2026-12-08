import {
  GENDERS,
  PATIENT_STATUSES,
  apiRoutes,
  roleHasPermission,
  type PatientListQuery,
  type PatientSummary,
} from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import { useAuth } from "@carebridge/portal-kit";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Icon,
  PageHeader,
  Pagination,
  Select,
  Spinner,
  TextField,
  type DataTableColumn,
} from "@carebridge/ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import { EmergencyAccessDialog } from "./EmergencyAccessDialog";
import { errorMessageKey } from "./errors";
import { useDebounced, useLoad } from "./hooks";

type SortKey = NonNullable<PatientListQuery["sort"]>;

export function PatientListPage({ basePath = "/patients" }: { basePath?: string }) {
  const { t, formatDate } = useI18n();
  const { api, session, can } = useAuth();
  const [q, setQ] = useState("");
  const [gender, setGender] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState<SortKey>("registeredAt");
  const [direction, setDirection] = useState<"asc" | "desc">("desc");
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const search = useDebounced(q, 300);

  // Organizations where this person may list patients; the filter appears only when there is a choice.
  const organizations = (session?.memberships ?? []).filter((m) =>
    roleHasPermission(m.role, "patient:read"),
  );

  const { state } = useLoad(
    () =>
      api.call(apiRoutes.listPatients, {
        query: {
          ...(search ? { q: search } : {}),
          ...(gender ? { gender: gender as (typeof GENDERS)[number] } : {}),
          ...(status ? { status: status as (typeof PATIENT_STATUSES)[number] } : {}),
          ...(from ? { registeredFrom: from } : {}),
          ...(to ? { registeredTo: to } : {}),
          ...(organizationId ? { organizationId } : {}),
          page,
          pageSize,
          sort,
          direction,
        },
      }),
    [
      api,
      search,
      gender,
      status,
      from,
      to,
      organizationId,
      page,
      pageSize,
      sort,
      direction,
      session?.activeOrganizationId,
    ],
  );

  const resetPage =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setPage(1);
    };
  const toggleSort = (key: SortKey) => {
    if (sort === key) setDirection(direction === "asc" ? "desc" : "asc");
    else {
      setSort(key);
      setDirection(key === "registeredAt" ? "desc" : "asc");
    }
    setPage(1);
  };
  const sortHeader = (key: SortKey, label: string) => (
    <button
      type="button"
      className="cb-sort"
      aria-pressed={sort === key}
      onClick={() => toggleSort(key)}
    >
      {label}
      {sort === key ? <span aria-hidden="true">{direction === "asc" ? "▲" : "▼"}</span> : null}
      {sort === key ? (
        <span className="cb-visually-hidden">
          {t(direction === "asc" ? "list.sortedAsc" : "list.sortedDesc")}
        </span>
      ) : null}
    </button>
  );

  const columns: DataTableColumn<PatientSummary>[] = [
    {
      key: "code",
      header: t("list.col.patientId"),
      render: (p) => (
        <Link className="cb-row-link cb-mono" to={`${basePath}/${p.id}`}>
          {p.patientCode}
        </Link>
      ),
    },
    {
      key: "name",
      header: t("list.col.name"),
      render: (p) => (
        <Link className="cb-row-link" to={`${basePath}/${p.id}`}>
          {p.fullName}
        </Link>
      ),
    },
    { key: "age", header: t("list.col.age"), render: (p) => p.age },
    { key: "gender", header: t("list.col.gender"), render: (p) => t(`gender.${p.gender}`) },
    {
      key: "mobile",
      header: t("list.col.mobile"),
      render: (p) =>
        p.mobile ? (
          <span className="cb-inline">
            <span dir="ltr">{p.mobile}</span>
            {p.mobileVerified ? <Badge tone="success">{t("patient.verified")}</Badge> : null}
          </span>
        ) : (
          "—"
        ),
    },
    {
      key: "mrn",
      header: t("list.col.mrn"),
      render: (p) => <span className="cb-mono">{p.mrn}</span>,
    },
    {
      key: "registered",
      header: t("list.col.registered"),
      render: (p) => formatDate(p.registeredAt, { dateStyle: "medium" }),
    },
    {
      key: "lastVisit",
      header: t("list.col.lastVisit"),
      render: (p) => (p.lastVisitAt ? formatDate(p.lastVisitAt, { dateStyle: "medium" }) : "—"),
    },
    {
      key: "status",
      header: t("list.col.status"),
      render: (p) => (
        <Badge tone={p.status === "active" ? "success" : "neutral"}>
          {t(`patientStatus.${p.status}`)}
        </Badge>
      ),
    },
    {
      key: "actions",
      pin: "end",
      header: t("list.col.actions"),
      render: (p) => (
        <span className="cb-inline">
          <Link to={`${basePath}/${p.id}`}>{t("list.view")}</Link>
          <Link to={`${basePath}/${p.id}?tab=personal&edit=1`}>{t("list.edit")}</Link>
        </span>
      ),
    },
  ];
  // Sortable columns get header buttons.
  columns[0] = {
    ...(columns[0] as DataTableColumn<PatientSummary>),
    header: t("list.col.patientId"),
  };

  const data = state.status === "ready" ? state.data : null;

  return (
    <div className="cb-page">
      <PageHeader
        title={t("nav.patients")}
        description={t("list.description")}
        actions={
          <div className="cb-actions">
            {can("patient:break_glass") ? (
              <Button variant="secondary" onClick={() => setEmergencyOpen(true)}>
                <Icon name="shield" />
                {t("emergency.open")}
              </Button>
            ) : null}
            {can("patient:register") ? (
              <Link className="cb-btn cb-btn--primary" to={`${basePath}/new`}>
                <Icon name="users" />
                {t("list.register")}
              </Link>
            ) : null}
          </div>
        }
      />

      <Card>
        <form className="cb-toolbar" role="search" onSubmit={(event) => event.preventDefault()}>
          <div className="cb-toolbar__wide">
            <TextField
              label={t("list.search")}
              type="search"
              value={q}
              placeholder={t("list.searchPlaceholder")}
              onChange={(event) => resetPage(setQ)(event.target.value)}
            />
          </div>
          <Select
            label={t("patient.field.gender")}
            value={gender}
            onChange={(e) => resetPage(setGender)(e.target.value)}
          >
            <option value="">{t("list.any")}</option>
            {GENDERS.map((g) => (
              <option key={g} value={g}>
                {t(`gender.${g}`)}
              </option>
            ))}
          </Select>
          <Select
            label={t("list.col.status")}
            value={status}
            onChange={(e) => resetPage(setStatus)(e.target.value)}
          >
            <option value="">{t("list.any")}</option>
            {PATIENT_STATUSES.filter((s) => s !== "merged").map((s) => (
              <option key={s} value={s}>
                {t(`patientStatus.${s}`)}
              </option>
            ))}
          </Select>
          <TextField
            label={t("list.registeredFrom")}
            type="date"
            value={from}
            onChange={(e) => resetPage(setFrom)(e.target.value)}
          />
          <TextField
            label={t("list.registeredTo")}
            type="date"
            value={to}
            onChange={(e) => resetPage(setTo)(e.target.value)}
          />
          {organizations.length > 1 ? (
            <Select
              label={t("common.organization")}
              value={organizationId}
              onChange={(e) => resetPage(setOrganizationId)(e.target.value)}
            >
              <option value="">{t("list.activeOrganization")}</option>
              {organizations.map((m) => (
                <option key={m.organizationId} value={m.organizationId}>
                  {m.organizationName}
                </option>
              ))}
            </Select>
          ) : null}
          <Select
            label={t("list.pageSize")}
            value={String(pageSize)}
            onChange={(e) => resetPage(setPageSize)(Number(e.target.value))}
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </form>

        <div className="cb-inline" style={{ padding: "0 1.5rem 0.75rem" }}>
          <span className="cb-muted">{t("list.sortBy")}</span>
          {sortHeader("name", t("list.col.name"))}
          {sortHeader("patientCode", t("list.col.patientId"))}
          {sortHeader("age", t("list.col.age"))}
          {sortHeader("registeredAt", t("list.col.registered"))}
        </div>

        {state.status === "loading" && (
          <div style={{ padding: "1.5rem" }}>
            <Spinner label={t("common.loading")} />
          </div>
        )}
        {state.status === "error" && (
          <div style={{ padding: "1.5rem" }}>
            <Alert tone="danger" role="alert">
              {t(errorMessageKey(state.error))}
            </Alert>
          </div>
        )}
        {data && data.items.length === 0 && (
          <EmptyState icon="users" title={t("list.empty.title")}>
            {t("list.empty.body")}
          </EmptyState>
        )}
        {data && data.items.length > 0 && (
          <>
            <DataTable
              caption={t("nav.patients")}
              columns={columns}
              rows={data.items}
              rowKey={(p) => p.id}
            />
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPageChange={setPage}
              labels={{
                previous: t("list.previous"),
                next: t("list.next"),
                summary: t("list.summary", {
                  from: (data.page - 1) * data.pageSize + 1,
                  to: Math.min(data.page * data.pageSize, data.total),
                  total: data.total,
                }),
              }}
            />
          </>
        )}
      </Card>

      <EmergencyAccessDialog
        open={emergencyOpen}
        onClose={() => setEmergencyOpen(false)}
        basePath={basePath}
      />
    </div>
  );
}
