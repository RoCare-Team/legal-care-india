/**
 * Shown the moment an admin link is clicked, while the next page's data loads
 * on the server. Without it the old page just sits there until the new one is
 * ready, which reads as "the click did nothing". The sidebar stays put (it is
 * in the layout); only the content area swaps to this.
 */
export default function AdminLoading() {
  return (
    <div className="animate-pulse" aria-busy="true" aria-label="Loading">
      <div className="mb-6 space-y-2">
        <div className="h-8 w-48 rounded-lg bg-ink/10" />
        <div className="h-4 w-72 rounded bg-ink/6" />
      </div>
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="h-11 flex-1 rounded-xl bg-ink/6" />
        <div className="h-11 w-36 rounded-xl bg-ink/6" />
        <div className="h-11 w-36 rounded-xl bg-ink/6" />
      </div>
      <div className="overflow-hidden rounded-2xl border border-ink/8 bg-surface">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 border-b border-ink/6 px-5 py-4 last:border-0">
            <div className="h-9 w-9 shrink-0 rounded-full bg-ink/8" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-1/3 rounded bg-ink/10" />
              <div className="h-3 w-1/4 rounded bg-ink/6" />
            </div>
            <div className="hidden h-3.5 w-24 rounded bg-ink/6 sm:block" />
            <div className="hidden h-3.5 w-20 rounded bg-ink/6 md:block" />
          </div>
        ))}
      </div>
    </div>
  );
}
