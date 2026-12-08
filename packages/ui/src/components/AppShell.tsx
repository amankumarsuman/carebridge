import { useCallback, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Button } from "./Button";
import { Icon } from "./Icon";

export interface AppShellLabels {
  skipToContent: string;
  openMenu: string;
  closeMenu: string;
  mainNavigation: string;
}

/**
 * Responsive frame: fixed sidebar on desktop, off-canvas drawer below 60rem.
 * Router-agnostic: callers pass the navigation and top bar content.
 */
export function AppShell({
  brand,
  navigation,
  topbar,
  banner,
  labels,
  children,
}: {
  brand: ReactNode;
  navigation: ReactNode;
  topbar: ReactNode;
  banner?: ReactNode;
  labels: AppShellLabels;
  children: ReactNode;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const close = useCallback(() => setDrawerOpen(false), []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen, close]);

  const onNavClick = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("a")) close();
  };

  return (
    <div className="cb-shell" data-drawer={drawerOpen ? "open" : "closed"}>
      <a className="cb-skip-link" href="#main-content">
        {labels.skipToContent}
      </a>
      <aside className="cb-sidebar" id="app-sidebar">
        <div className="cb-sidebar__brand">{brand}</div>
        <nav className="cb-sidebar__nav" aria-label={labels.mainNavigation} onClick={onNavClick}>
          {navigation}
        </nav>
      </aside>
      <div className="cb-scrim" onClick={close} aria-hidden="true" />
      <div className="cb-main">
        <div className="cb-main__top">
          {banner}
          <header className="cb-topbar">
            <Button
              variant="ghost"
              iconOnly
              className="cb-topbar__menu"
              aria-label={drawerOpen ? labels.closeMenu : labels.openMenu}
              aria-expanded={drawerOpen}
              aria-controls="app-sidebar"
              onClick={() => setDrawerOpen((open) => !open)}
            >
              <Icon name={drawerOpen ? "close" : "menu"} />
            </Button>
            {topbar}
          </header>
        </div>
        <main id="main-content" className="cb-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
