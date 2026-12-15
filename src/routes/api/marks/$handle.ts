import { createFileRoute } from "@tanstack/react-router";
import { PLATFORM } from "@/lib/brand/platform";

/**
 * A maker's mark as a picture, for an <img> that only knows the handle. Never a 404 or a
 * 500: whatever goes wrong, the answer is the site's mark, so no picture shows broken.
 */
export const Route = createFileRoute("/api/marks/$handle")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        try {
          const { markAnswer } = await import("@/lib/qr/brand-mark.server");
          return await markAnswer(params.handle, request);
        } catch {
          // The module itself did not load: still the site's mark, but not kept anywhere.
          return new Response(null, {
            status: 302,
            headers: { location: PLATFORM.mark, "cache-control": "no-store" },
          });
        }
      },
    },
  },
});
