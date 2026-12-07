export function DashboardSkeleton() {
  return (
    <div className="skeleton-stack" aria-busy="true" aria-label="Loading simulation results">
      <div className="overview-4col">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="panel skeleton-kpi">
            <div className="skeleton-line w-60" />
            <div className="skeleton-line w-40 h-lg" />
            <div className="skeleton-line w-80" />
            <div className="skeleton-line w-70" />
          </div>
        ))}
      </div>
      <div className="panel skeleton-hero">
        <div className="skeleton-line w-40" />
        <div className="skeleton-line w-90 h-lg" />
        <div className="skeleton-line w-80" />
      </div>
    </div>
  );
}
