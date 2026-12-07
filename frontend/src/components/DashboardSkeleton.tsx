export function DashboardSkeleton() {
  return (
    <div className="skeleton-stack" aria-busy="true" aria-label="Loading simulation results">
      <div className="panel skeleton-hero">
        <div className="skeleton-line w-40" />
        <div className="skeleton-line w-70 h-lg" />
        <div className="skeleton-line w-90" />
      </div>
      <div className="kpi-grid">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="panel skeleton-kpi">
            <div className="skeleton-line w-60" />
            <div className="skeleton-line w-40 h-lg" />
            <div className="skeleton-line w-80" />
          </div>
        ))}
      </div>
    </div>
  );
}
