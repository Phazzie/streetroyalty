import { createFileRoute } from "@tanstack/react-router";
import { siteOrigin, sitemapXml } from "@/lib/site/crawl";

/** Every page worth finding: the site's own, each published piece and each maker selling one. */
export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const origin = siteOrigin(process.env.APP_PUBLIC_URL, request.url);
        try {
          const { sitemapData } = await import("@/lib/site/sitemap.server");
          return new Response(sitemapXml(origin, await sitemapData()), {
            headers: {
              "content-type": "application/xml; charset=utf-8",
              "cache-control": "public, max-age=3600, s-maxage=3600",
            },
          });
        } catch (error) {
          console.error("[sitemap] the pieces did not load", error);
          return new Response("The sitemap is not available right now.", {
            status: 503,
            headers: {
              "content-type": "text/plain; charset=utf-8",
              "cache-control": "no-store",
              "retry-after": "300",
            },
          });
        }
      },
    },
  },
});
