export function LoadingSkeleton() {
  return (
    <div className="animate-pulse space-y-6" role="status" aria-label="Loading dashboard">
      {/* Welcome skeleton */}
      <div className="flex items-end justify-between">
        <div>
          <div className="h-7 w-72 bg-sage/60 rounded-lg" />
          <div className="h-4 w-96 bg-sage/40 rounded mt-2" />
        </div>
        <div className="flex gap-2">
          <div className="h-9 w-36 bg-sage/40 rounded-lg" />
          <div className="h-9 w-28 bg-sage/60 rounded-lg" />
        </div>
      </div>

      {/* KPI skeletons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="cliniq-card">
            <div className="flex items-start justify-between mb-3">
              <div className="h-9 w-9 bg-sage/60 rounded-lg" />
              <div className="h-5 w-16 bg-sage/40 rounded-full" />
            </div>
            <div className="h-8 w-20 bg-sage/60 rounded mb-2" />
            <div className="h-3 w-28 bg-sage/40 rounded" />
            <div className="h-3 w-36 bg-sage/30 rounded mt-1" />
          </div>
        ))}
      </div>

      {/* Chart skeletons */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="cliniq-card h-80">
          <div className="h-5 w-48 bg-sage/60 rounded mb-4" />
          <div className="space-y-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i}>
                <div className="h-3 w-24 bg-sage/40 rounded mb-1.5" />
                <div className="h-2.5 w-full bg-sage/30 rounded-full" />
              </div>
            ))}
          </div>
        </div>
        <div className="cliniq-card h-80">
          <div className="h-5 w-36 bg-sage/60 rounded mb-4" />
          <div className="h-52 bg-sage/30 rounded-lg" />
        </div>
      </div>

      <span className="sr-only">Loading</span>
    </div>
  );
}
