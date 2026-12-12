import { createFileRoute } from "@tanstack/react-router";

/**
 * A piece's picture on its own address, so the rack, maker and store lists carry a link and
 * not the picture. Published pieces for everyone, a draft for its owner only, else 404.
 * The site's safety headers (src/lib/site/security-headers.ts) come from the route rules.
 */
export const Route = createFileRoute("/api/pieces/$id/picture")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          const { pictureAnswer, sessionViewer } = await import("@/lib/social/picture.server");
          return await pictureAnswer(params.id, sessionViewer);
        } catch {
          const { pictureMissing } = await import("@/lib/social/picture");
          return pictureMissing();
        }
      },
    },
  },
});
