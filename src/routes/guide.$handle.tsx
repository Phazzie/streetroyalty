import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { BrandGuide } from "@/components/site/brand-guide";
import { SiteShell } from "@/components/site/shell";
import { guideMeta } from "@/lib/brand/guide";
import { brandGuide } from "@/lib/brand/guide-api";

export const Route = createFileRoute("/guide/$handle")({
  component: GuidePage,
  notFoundComponent: GuideNotFound,
  // A handle nobody has, or a brand with nothing on the rack yet, is a 404. A held old
  // handle moves (301) to the one its maker uses now. When the read itself fails, the page
  // still opens and says so.
  loader: async ({ params, location }) => {
    let read: Awaited<ReturnType<typeof brandGuide>>;
    try {
      read = await brandGuide({ data: { handle: params.handle } });
    } catch {
      return { guide: null, failed: true };
    }
    if (read && "moved" in read) {
      throw redirect({
        to: "/guide/$handle",
        params: { handle: read.moved },
        search: location.search,
        statusCode: 301,
        headers: { "cache-control": "public, max-age=300" },
      });
    }
    if (!read || "closed" in read) throw notFound();
    return { guide: read, failed: false };
  },
  head: ({ loaderData }) => ({ meta: guideMeta(loaderData?.guide?.name) }),
});

function GuidePage() {
  const { guide } = Route.useLoaderData();
  return (
    <SiteShell>
      {guide ? (
        <BrandGuide guide={guide} />
      ) : (
        <section className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-6">
          <p className="eyebrow">Brand guide</p>
          <p className="mt-4 max-w-md text-lg">This guide didn't load. Try again in a moment.</p>
        </section>
      )}
    </SiteShell>
  );
}

/** Nobody by that handle, or nothing of theirs on the rack yet. Answered as a 404. */
function GuideNotFound() {
  const { handle: raw } = Route.useParams();
  const handle = raw.replace(/^@+/, "").slice(0, 40);
  return (
    <SiteShell>
      <section className="mx-auto w-full max-w-7xl px-4 py-16 sm:px-6 md:py-24">
        <p className="eyebrow">Brand guide</p>
        <h1 className="display mt-3 text-7xl sm:text-8xl">Not open yet.</h1>
        <p className="mt-6 max-w-md text-lg">
          A brand guide opens once @{handle} has a piece on the rack.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            to="/m/$handle"
            params={{ handle }}
            className="inline-flex h-14 items-center border-2 border-ink bg-accent px-6 font-display text-sm tracking-wider text-accent-fg uppercase"
          >
            Their page
          </Link>
          <Link
            to="/rack"
            className="inline-flex h-14 items-center border-2 border-ink px-6 font-display text-sm tracking-wider text-fg uppercase transition-colors duration-150 hover:bg-fg/10"
          >
            Back to the rack
          </Link>
        </div>
      </section>
    </SiteShell>
  );
}
