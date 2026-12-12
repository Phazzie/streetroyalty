import { createFileRoute } from "@tanstack/react-router";

/** Browsers and crawlers ask for /favicon.ico whatever the page says; send them the icon. */
export const Route = createFileRoute("/favicon.ico")({
  server: {
    handlers: {
      GET: () =>
        new Response(null, {
          status: 301,
          headers: {
            location: "/pwa/icon-192.png",
            "cache-control": "public, max-age=86400, s-maxage=86400",
          },
        }),
    },
  },
});
