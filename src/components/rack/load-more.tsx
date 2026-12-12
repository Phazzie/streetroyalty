/**
 * The end of the rail: how many pieces are hanging, and a button that brings the next 48.
 * The rack and a maker's page put it under their grid while there are more to show.
 */
import { ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";

type LoadMoreProps = {
  /** Pieces showing now. */
  shown: number;
  /** All of them, when the page knows (a maker's count). */
  total?: number;
  loading: boolean;
  /** Why the last try failed, if it did. */
  error?: string;
  onMore: () => void;
  /** "poster" wears a store's poster button; "app" is the site's ghost button. */
  tone?: "app" | "poster";
};

export function LoadMore({ shown, total, loading, error, onMore, tone = "app" }: LoadMoreProps) {
  const known = total !== undefined && total > shown;
  const filled = known ? Math.max(4, Math.min(100, (shown / total) * 100)) : 0;
  const label = (
    <>
      {loading ? "Loading" : "Load more"}
      <ArrowDown className={`h-4 w-4 ${loading ? "motion-safe:animate-bounce" : ""}`} aria-hidden="true" />
    </>
  );
  return (
    <div className={tone === "poster" ? "mt-14" : "mt-8"}>
      {/* The rail: how far along the maker's pieces this page has got. */}
      <div className="relative h-0.5 bg-line" aria-hidden="true">
        {known ? (
          <div
            className="absolute inset-y-0 left-0 bg-accent transition-[width] duration-700 ease-out"
            style={{ width: `${filled}%` }}
          />
        ) : null}
      </div>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p
          className="font-display text-xs tracking-[0.16em] text-muted uppercase"
          aria-live="polite"
        >
          {known ? `${shown} of ${total} on the rail` : `${shown} on the rail so far`}
        </p>
        {tone === "poster" ? (
          <button
            type="button"
            className="pf-btn pf-btn-ghost w-full justify-center disabled:pointer-events-none disabled:text-[var(--pf-muted)] disabled:shadow-[inset_0_0_0_2px_var(--pf-line)] sm:w-auto"
            disabled={loading}
            aria-busy={loading}
            onClick={onMore}
          >
            {label}
          </button>
        ) : (
          <Button
            variant="ghost"
            className="w-full font-display tracking-[0.08em] uppercase sm:w-auto sm:min-w-52"
            disabled={loading}
            aria-busy={loading}
            onClick={onMore}
          >
            {label}
          </Button>
        )}
      </div>
      {error ? (
        <p role="alert" className="mt-3 border-2 border-accent p-3 text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
