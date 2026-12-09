function Bar({ className }: { className: string }) {
  return (
    <div className={`animate-pulse rounded bg-muted motion-reduce:animate-none ${className}`} />
  );
}

export default function CrmLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4" aria-busy="true">
      <div className="flex flex-col gap-2">
        <Bar className="h-8 w-24" />
        <Bar className="h-4 w-72" />
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border md:grid-cols-5">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="flex min-h-28 flex-col gap-2 bg-card p-3">
            <Bar className="size-7" />
            <Bar className="h-4 w-24" />
            <Bar className="h-6 w-12" />
          </div>
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="flex flex-col gap-3 rounded-md border bg-card p-4">
            <Bar className="h-4 w-32" />
            <Bar className="h-3 w-48" />
            {Array.from({ length: 4 }).map((__, row) => (
              <Bar key={row} className="h-8 w-full" />
            ))}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3 rounded-md border bg-card p-4">
        <Bar className="h-4 w-36" />
        {Array.from({ length: 4 }).map((_, row) => (
          <Bar key={row} className="h-8 w-full" />
        ))}
      </div>
    </div>
  );
}
