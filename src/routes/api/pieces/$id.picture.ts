import { createFileRoute } from "@tanstack/react-router";

/**
 * A piece's picture on its own address, so every list carries a link and not the picture.
 * Published pieces to anyone; a draft only to its owner or an admin, read from the session
 * (picture.server.ts). Anything else is a 404.
 * The site's safety headers (src/lib/site/security-headers.ts) come from the route rules.
 */
export const Route = createFileRoute("/api/pieces/$id/picture")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        try {
          const { pictureAnswer } = await import("@/lib/social/picture.server");
          return await pictureAnswer(params.id, request);
        } catch {
          const { pictureMissing } = await import("@/lib/social/picture");
          return pictureMissing();
        }
      },
    },
  },
});
