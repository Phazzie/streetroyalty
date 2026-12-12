import { createFileRoute } from "@tanstack/react-router";
import { robotsTxt, siteOrigin } from "@/lib/site/crawl";

/** Lets crawlers in, keeps them off pages about one person, and names the sitemap. */
export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(robotsTxt(siteOrigin(process.env.APP_PUBLIC_URL, request.url)), {
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "public, max-age=3600, s-maxage=3600",
          },
        }),
    },
  },
});
