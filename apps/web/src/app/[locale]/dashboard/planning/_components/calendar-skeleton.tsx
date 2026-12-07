/**
 * What shows while the calendar loads: the toolbar and a six-week month grid
 * in the calendar's own layout, so nothing jumps when the calendar appears.
 */
export function CalendarSkeleton() {
  return (
    <div className="flex h-full min-h-0 flex-col" aria-busy="true" aria-live="polite">
      <div className="border-border flex items-center gap-3 border-b px-4 py-3">
        <div className="bg-muted h-8 w-20 animate-pulse rounded-md" />
        <div className="bg-muted h-8 w-16 animate-pulse rounded-md" />
        <div className="bg-muted h-6 w-48 animate-pulse rounded" />
        <div className="ml-auto flex gap-2">
          <div className="bg-muted h-8 w-56 animate-pulse rounded-md" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="border-border hidden w-64 shrink-0 flex-col gap-3 border-r p-4 lg:flex">
          <div className="bg-muted h-48 w-full animate-pulse rounded-md" />
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="bg-muted h-5 w-3/4 animate-pulse rounded" />
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="border-border grid grid-cols-7 border-b">
            {Array.from({ length: 7 }).map((_, index) => (
              <div key={index} className="flex justify-center py-2">
                <div className="bg-muted h-3 w-8 animate-pulse rounded" />
              </div>
            ))}
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
            {Array.from({ length: 42 }).map((_, index) => (
              <div key={index} className="border-border border-b border-r p-2">
                <div className="bg-muted h-3 w-5 animate-pulse rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
