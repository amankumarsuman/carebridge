import type { MessageKey } from "@carebridge/i18n";
import { useI18n } from "@carebridge/i18n/react";
import { Card, EmptyState, PageHeader } from "@carebridge/ui";
import { Link } from "react-router-dom";
import type { NavItemConfig } from "../portal-config";

export function ComingSoonPage({ item }: { item: NavItemConfig }) {
  const { t } = useI18n();
  return (
    <div className="cb-page">
      <PageHeader title={t(item.labelKey)} />
      <Card>
        <EmptyState
          icon={item.icon}
          title={t("common.comingSoon.title", { module: t(item.labelKey) })}
        >
          {t("common.comingSoon.body")}
        </EmptyState>
      </Card>
    </div>
  );
}

export function NotFoundPage() {
  const { t } = useI18n();
  const key = (suffix: "title" | "body"): MessageKey => `common.notFound.${suffix}`;
  return (
    <Card>
      <EmptyState
        icon="file"
        title={t(key("title"))}
        action={<Link to="/">{t("common.backToDashboard")}</Link>}
      >
        {t(key("body"))}
      </EmptyState>
    </Card>
  );
}
