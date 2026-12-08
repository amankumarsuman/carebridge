import { AppShell, Avatar, Button, Icon, Select } from "@carebridge/ui";
import { useI18n } from "@carebridge/i18n/react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { useDashboardSource } from "../dashboard/source";
import type { PortalConfig } from "../portal-config";
import { LanguageSelect } from "./LanguageSelect";

export function PortalLayout({ config }: { config: PortalConfig }) {
  const { t } = useI18n();
  const { session, activeMembership, can, logout, switchOrganization } = useAuth();
  const source = useDashboardSource();

  if (!session || !activeMembership) return null;
  const visibleNav = config.navigation.filter((item) => !item.permission || can(item.permission));

  return (
    <AppShell
      labels={{
        skipToContent: t("common.skipToContent"),
        openMenu: t("common.openMenu"),
        closeMenu: t("common.closeMenu"),
        mainNavigation: t("common.mainNavigation"),
      }}
      banner={
        source.kind === "demo" ? <div className="cb-banner">{t("common.demoBanner")}</div> : null
      }
      brand={
        <>
          <span className="cb-brand-mark">
            <Icon name="heart" />
          </span>
          <span>
            {t("app.name")}
            <span className="cb-brand-sub">{t(`portal.${config.portal}.name`)}</span>
          </span>
        </>
      }
      navigation={
        <ul className="cb-nav">
          {visibleNav.map((item) => (
            <li key={item.id}>
              <NavLink to={item.path} end={item.path === "/"} className="cb-nav__link">
                <Icon name={item.icon} />
                {t(item.labelKey)}
              </NavLink>
            </li>
          ))}
        </ul>
      }
      topbar={
        <>
          <div className="cb-topbar__group">
            {session.memberships.length > 1 ? (
              <Select
                compact
                hideLabel
                label={t("common.organization")}
                value={session.activeOrganizationId}
                onChange={(event) => void switchOrganization(event.target.value)}
              >
                {session.memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organizationName}
                  </option>
                ))}
              </Select>
            ) : (
              <strong className="cb-topbar__hide-sm">{activeMembership.organizationName}</strong>
            )}
          </div>
          <div className="cb-topbar__spacer" />
          <LanguageSelect />
          <div className="cb-user">
            <Avatar name={session.user.fullName} />
            <div className="cb-user__text">
              <span className="cb-user__name">{session.user.fullName}</span>
              <span className="cb-user__role">{t(`role.${activeMembership.role}`)}</span>
            </div>
          </div>
          <Button
            variant="secondary"
            onClick={() => void logout()}
            aria-label={t("common.signOut")}
          >
            <Icon name="logout" />
            <span className="cb-topbar__hide-sm">{t("common.signOut")}</span>
          </Button>
        </>
      }
    >
      <Outlet />
    </AppShell>
  );
}
