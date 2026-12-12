import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { SiteShell } from "@/components/site/shell";

/**
 * Any address the site doesn't have. It still answers 404, but in the site's own look,
 * with the way back to the rack. Her eye is out looking for the page.
 */
export function NotFoundPage() {
  return (
    <SiteShell>
      <section className="mx-auto grid w-full max-w-7xl items-center gap-10 px-4 py-16 sm:px-6 md:grid-cols-[1.2fr_1fr] md:py-28">
        <div>
          <p className="eyebrow text-sm text-accent">404</p>
          <h1 className="display mt-3 text-7xl sm:text-8xl lg:text-9xl">Nothing here.</h1>
          <p className="mt-6 max-w-md text-lg text-muted">
            That link doesn't go anywhere. The rack is a good place to start.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              to="/rack"
              className="sticker-shadow inline-flex h-14 items-center gap-2 border-2 border-ink bg-accent px-6 font-display text-sm tracking-wider text-accent-fg uppercase transition-transform duration-150 active:scale-[0.98]"
            >
              Back to the rack
              <ArrowRight className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
            </Link>
            <Link
              to="/"
              className="inline-flex h-14 items-center border-2 border-fg/70 px-6 font-display text-sm tracking-wider text-fg uppercase transition-colors duration-150 hover:bg-fg/10"
            >
              Home
            </Link>
          </div>
        </div>
        <img
          src="/chey/chy-eye.svg"
          alt=""
          width={492}
          height={330}
          className="order-first mx-auto w-40 sm:w-56 md:order-none md:w-full md:max-w-md"
        />
      </section>
    </SiteShell>
  );
}
