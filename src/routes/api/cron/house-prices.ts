import { createFileRoute } from "@tanstack/react-router";

/**
 * The v2 house price drift check, run by the `house-price-drift` schedule in vercel.json.
 * Answers only a request carrying CRON_SECRET. Catalog price reads only; no order is placed.
 */
export const Route = createFileRoute("/api/cron/house-prices")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.CRON_SECRET?.trim();
        const { safeEqualText } = await import("@/lib/pod/signature");
        if (!secret || !safeEqualText(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { checkHousePriceDrift } = await import("@/lib/pod/house-prices.server");
        const { recomputeRetailCents } = await import("@/lib/stores/retail.server");
        try {
          const report = await checkHousePriceDrift();
          const repriced = await recomputeRetailCents(Date.now() + 60_000);
          return Response.json({ ...report, repriced }, { status: report.drift.length > 0 ? 502 : 200 });
        } catch (error) {
          const message = error instanceof Error ? error.message.slice(0, 300) : "Price check failed";
          return Response.json({ error: message }, { status: 502 });
        }
      },
    },
  },
});
