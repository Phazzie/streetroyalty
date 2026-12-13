import { createFileRoute } from "@tanstack/react-router";

/**
 * The daily catalog refresh, run by the `catalog-sync` schedule in vercel.json. The
 * route is public, so it answers only a request carrying CRON_SECRET, which Vercel
 * sends on scheduled runs. With no secret set it refuses everything.
 */
export const Route = createFileRoute("/api/cron/catalog")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.CRON_SECRET?.trim();
        const { safeEqualText } = await import("@/lib/pod/signature");
        if (!secret || !safeEqualText(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { catalogReaderFromEnv, syncCatalog } = await import("@/lib/pod/catalog.server");
        // Vercel gives a function 300 seconds; stop reading details well before that.
        const deadline = Date.now() + 230_000;
        const report = await syncCatalog({ reader: catalogReaderFromEnv(process.env, deadline), deadline });
        return Response.json(report, { status: report.error ? 502 : 200 });
      },
    },
  },
});
