import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="cb-page__header">
      <div>
        <h1>{title}</h1>
        {description ? <p className="cb-page__description">{description}</p> : null}
      </div>
      {actions}
    </header>
  );
}
