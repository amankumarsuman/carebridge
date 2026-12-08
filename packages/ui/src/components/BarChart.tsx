export interface BarChartPoint {
  label: string;
  value: number;
}

/** Dependency-free bar chart. The summary text is exposed to screen readers instead of every bar. */
export function BarChart({
  points,
  summary,
}: {
  points: readonly BarChartPoint[];
  summary: string;
}) {
  const max = Math.max(1, ...points.map((p) => p.value));
  return (
    <div className="cb-bars" role="img" aria-label={summary}>
      {points.map((point) => (
        <div className="cb-bars__item" key={point.label}>
          <div className="cb-bars__track">
            <div
              className="cb-bars__bar"
              style={{ blockSize: `${Math.round((point.value / max) * 100)}%` }}
            />
          </div>
          <span className="cb-bars__label">{point.label}</span>
        </div>
      ))}
    </div>
  );
}
