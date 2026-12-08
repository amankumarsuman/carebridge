import { Button } from "./Button";

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  labels,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange(page: number): void;
  labels: { previous: string; next: string; summary: string };
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav className="cb-pagination" aria-label={labels.summary}>
      <span className="cb-pagination__summary" aria-live="polite">
        {labels.summary}
      </span>
      <div className="cb-pagination__buttons">
        <Button variant="secondary" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          {labels.previous}
        </Button>
        <Button variant="secondary" disabled={page >= pages} onClick={() => onPageChange(page + 1)}>
          {labels.next}
        </Button>
      </div>
    </nav>
  );
}
