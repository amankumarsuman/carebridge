import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../cx";
import { Icon, type IconName } from "./Icon";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export function Card({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <section className={cx("cb-card", className)} {...rest} />;
}

export function CardHeader({ children }: { children: ReactNode }) {
  return (
    <div className="cb-card__header">
      <h2>{children}</h2>
    </div>
  );
}

export function CardBody({ flush, children }: { flush?: boolean; children: ReactNode }) {
  return <div className={cx("cb-card__body", flush && "cb-card__body--flush")}>{children}</div>;
}

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("cb-badge", `cb-badge--${tone}`)}>{children}</span>;
}

export function Alert({
  tone = "neutral",
  title,
  children,
  role,
}: {
  tone?: Tone;
  title?: string;
  children: ReactNode;
  role?: "alert" | "status";
}) {
  return (
    <div className={cx("cb-alert", `cb-alert--${tone}`)} role={role}>
      {title ? <p className="cb-alert__title">{title}</p> : null}
      <p>{children}</p>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span role="status" style={{ display: "inline-flex", gap: "0.5rem", alignItems: "center" }}>
      <span className="cb-spinner" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function EmptyState({
  icon = "inbox",
  title,
  children,
  action,
}: {
  icon?: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="cb-empty">
      <span className="cb-empty__icon">
        <Icon name={icon} size={36} />
      </span>
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => [...part][0] ?? "")
    .join("")
    .toUpperCase();
  return (
    <span className="cb-avatar" aria-hidden="true">
      {initials}
    </span>
  );
}

export function StatCard({
  label,
  value,
  delta,
}: {
  label: string;
  value: ReactNode;
  delta?: { text: string; tone: Tone } | undefined;
}) {
  return (
    <div className="cb-card cb-stat">
      <p className="cb-stat__label">{label}</p>
      <p className="cb-stat__value">{value}</p>
      {delta ? (
        <p className={cx("cb-stat__delta", `cb-stat__delta--${delta.tone}`)}>{delta.text}</p>
      ) : null}
    </div>
  );
}
