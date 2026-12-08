import type { Portal } from "./portals";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

/**
 * Dashboard view-model shared by every portal. `K` is the translation-key type
 * (supplied by @carebridge/i18n) so labels stay type-checked without this
 * package depending on the i18n package.
 */
export type DashboardCell<K extends string = string> =
  | { kind: "text"; value: string }
  | { kind: "status"; labelKey: K; tone: Tone }
  | { kind: "datetime"; value: string };

export interface DashboardStat<K extends string = string> {
  id: string;
  labelKey: K;
  value: number | string;
  /** Optional change indicator, e.g. +4 compared to last week. */
  delta?: { direction: "up" | "down" | "flat"; text: string; tone: Tone };
}

export interface DashboardTable<K extends string = string> {
  titleKey: K;
  columns: { key: string; labelKey: K }[];
  rows: { id: string; cells: Record<string, DashboardCell<K>> }[];
}

export interface DashboardActivity<K extends string = string> {
  id: string;
  messageKey: K;
  params?: Record<string, string | number>;
  at: string;
}

export interface DashboardTrend<K extends string = string> {
  titleKey: K;
  points: { label: string; value: number }[];
}

export interface DashboardData<K extends string = string> {
  portal: Portal;
  stats: DashboardStat<K>[];
  table: DashboardTable<K>;
  trend: DashboardTrend<K>;
  activity: DashboardActivity<K>[];
}

/** Where dashboard data comes from. Demo and API implementations are kept in separate packages. */
export interface DashboardDataSource<K extends string = string> {
  readonly kind: "demo" | "api";
  load(portal: Portal): Promise<DashboardData<K> | null>;
}
