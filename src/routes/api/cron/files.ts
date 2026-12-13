import { createFileRoute } from "@tanstack/react-router";

/**
 * The daily print file sweep, run by the `file-sweep` schedule in vercel.json. Guarded like
 * the catalog cron: only a request carrying CRON_SECRET, and nothing at all with no secret set.
 * Answers the sweep's report: counts, bytes and ids, never file data.
 */
export const Route = createFileRoute("/api/cron/files")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.CRON_SECRET?.trim();
        const { safeEqualText } = await import("@/lib/pod/signature");
        if (!secret || !safeEqualText(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { sweepFiles } = await import("@/lib/files/sweep.server");
        const report = await sweepFiles({ limit: 500, deadline: Date.now() + 60_000 });
        return Response.json(report, { status: report.error ? 500 : 200 });
      },
    },
  },
});
