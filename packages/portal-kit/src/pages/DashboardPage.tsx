import type { DashboardCell, DashboardData } from "@carebridge/contracts";
import { useI18n } from "@carebridge/i18n/react";
import type { MessageKey } from "@carebridge/i18n";
import {
  Alert,
  Badge,
  BarChart,
  Card,
  CardBody,
  CardHeader,
  DataTable,
  EmptyState,
  PageHeader,
  Spinner,
  StatCard,
} from "@carebridge/ui";
import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { useDashboardSource } from "../dashboard/source";
import type { PortalConfig } from "../portal-config";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; data: DashboardData<MessageKey> | null }
  | { status: "error" };

export function DashboardPage({ config }: { config: PortalConfig }) {
  const { t, formatNumber, formatDate, formatRelative } = useI18n();
  const { session, activeMembership } = useAuth();
  const source = useDashboardSource();
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    source.load(config.portal).then(
      (data) => !cancelled && setState({ status: "ready", data }),
      () => !cancelled && setState({ status: "error" }),
    );
    return () => {
      cancelled = true;
    };
  }, [source, config.portal, session?.activeOrganizationId]);

  const renderCell = (cell: DashboardCell<MessageKey>) => {
    switch (cell.kind) {
      case "text":
        return cell.value;
      case "status":
        return <Badge tone={cell.tone}>{t(cell.labelKey)}</Badge>;
      case "datetime":
        return <time dateTime={cell.value}>{formatDate(cell.value)}</time>;
    }
  };

  return (
    <div className="cb-page">
      <PageHeader
        title={t("dashboard.welcome", { name: session?.user.fullName ?? "" })}
        description={t("dashboard.subtitle", {
          organization: activeMembership?.organizationName ?? "",
        })}
      />

      {state.status === "loading" && <Spinner label={t("common.loading")} />}
      {state.status === "error" && (
        <Alert tone="danger" title={t("common.error.title")} role="alert">
          {t("common.error.body")}
        </Alert>
      )}
      {state.status === "ready" && state.data === null && (
        <Card>
          <EmptyState icon="dashboard" title={t("common.noData.title")}>
            {t("common.noData.body")}
          </EmptyState>
        </Card>
      )}
      {state.status === "ready" && state.data && (
        <>
          <div className="cb-grid-stats">
            {state.data.stats.map((stat) => (
              <StatCard
                key={stat.id}
                label={t(stat.labelKey)}
                value={typeof stat.value === "number" ? formatNumber(stat.value) : stat.value}
                delta={stat.delta}
              />
            ))}
          </div>
          <div className="cb-grid-main">
            <div className="cb-stack">
              <Card>
                <CardHeader>{t(state.data.table.titleKey)}</CardHeader>
                <CardBody flush>
                  <DataTable
                    caption={t(state.data.table.titleKey)}
                    columns={state.data.table.columns.map((column) => ({
                      key: column.key,
                      header: t(column.labelKey),
                      render: (row: DashboardData<MessageKey>["table"]["rows"][number]) => {
                        const cell = row.cells[column.key];
                        return cell ? renderCell(cell) : null;
                      },
                    }))}
                    rows={state.data.table.rows}
                    rowKey={(row) => row.id}
                  />
                </CardBody>
              </Card>
              <Card>
                <CardHeader>{t(state.data.trend.titleKey)}</CardHeader>
                <CardBody>
                  <BarChart
                    points={state.data.trend.points}
                    summary={`${t(state.data.trend.titleKey)}: ${state.data.trend.points
                      .map((p) => `${p.label} ${formatNumber(p.value)}`)
                      .join(", ")}`}
                  />
                </CardBody>
              </Card>
            </div>
            <Card>
              <CardHeader>{t("common.recentActivity")}</CardHeader>
              <CardBody flush>
                <ul className="cb-list">
                  {state.data.activity.map((item) => (
                    <li key={item.id} className="cb-list__item">
                      <span>{t(item.messageKey, item.params)}</span>
                      <time className="cb-list__meta" dateTime={item.at}>
                        {formatRelative(item.at)}
                      </time>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
