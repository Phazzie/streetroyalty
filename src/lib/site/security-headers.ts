/**
 * The safety headers the site sends, and the only place they live (vercel.json has none).
 * They go in as Nitro route rules (vite.config.ts). Nitro writes them into Vercel's routing
 * (`.vercel/output/config.json`), which adds them to every answer, files from the CDN like
 * /favicon.svg and error pages included. Nitro's own server also sets them on the pages,
 * server functions and sign-in answers it serves, though h3 drops them on error answers.
 *
 * Left out on purpose: X-Frame-Options (it can't name grok.com, and the Grok preview frames
 * the site), Cross-Origin-Opener-Policy (it cuts the sign-in popup off from the page),
 * Cross-Origin-Embedder-Policy and Cross-Origin-Resource-Policy (they block the grok.com
 * badge script and outside pictures), and HSTS (Vercel already sends it). Camera and
 * microphone stay allowed: try-on and speech input use them.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(), usb=(), payment=()",
  // Only the site and the Grok preview (grok.com, as preview-embedder-origin.ts trusts) may
  // frame it, against clickjacking on sign-in and checkout. Nothing else in this policy, so
  // it can't block the grok.com badge script, Stripe or outside pictures.
  "Content-Security-Policy": "frame-ancestors 'self' https://grok.com https://*.grok.com",
};

/** Answers about one person, never kept by a shared cache. */
const NO_STORE: Record<string, string> = { "Cache-Control": "private, no-store" };

export const SECURITY_ROUTE_RULES = {
  "/**": { headers: SECURITY_HEADERS },
  "/_serverFn/**": { headers: NO_STORE },
  "/api/auth/**": { headers: NO_STORE },
};

export type VercelRoute = {
  src?: string;
  dest?: string;
  status?: number;
  headers?: Record<string, string>;
  continue?: boolean;
  handle?: string;
};

/** The Vercel route `src` Nitro writes for each of the rules above. */
export const OWN_HEADER_ROUTES: ReadonlySet<string> = new Set(
  Object.keys(SECURITY_ROUTE_RULES).map((path) => path.replace("/**", "/(.*)")),
);

/**
 * Nitro writes a header-only Vercel route without `continue`. Vercel only goes on matching
 * past a matched route that has `continue: true`, so without it a request could stop there
 * before reaching the page or the server. vercel.json's own `headers` become the same route
 * with `continue: true`; this makes ours match. Only the routes for the rules above change:
 * Nitro's own `/assets/(.*)` cache route stays as it is, so a missing hashed file still gets
 * Vercel's 404. Redirects (a status) and rewrites (a dest) are left alone.
 */
export function continueHeaderRoutes(routes: VercelRoute[]): VercelRoute[] {
  return routes.map((route) =>
    route.headers &&
    route.src !== undefined &&
    OWN_HEADER_ROUTES.has(route.src) &&
    !route.handle &&
    route.dest === undefined &&
    route.status === undefined
      ? { ...route, continue: true }
      : route,
  );
}

type NitroLike = {
  options: { preset: string; output: { dir: string } };
  hooks: { hook: (name: "compiled", fn: () => Promise<void>) => unknown };
};

/**
 * Fixes config.json once Nitro's Vercel preset has written it. Modules' hooks run after the
 * preset's, so the file is there when this runs.
 */
export const continueHeaderRoutesModule = {
  name: "site:continue-header-routes",
  setup(nitro: NitroLike) {
    if (!nitro.options.preset.startsWith("vercel")) return;
    nitro.hooks.hook("compiled", async () => {
      const { readFile, writeFile } = await import("node:fs/promises");
      const file = `${nitro.options.output.dir}/config.json`;
      const config = JSON.parse(await readFile(file, "utf8")) as { routes?: VercelRoute[] };
      config.routes = continueHeaderRoutes(config.routes ?? []);
      await writeFile(file, JSON.stringify(config, null, 2));
    });
  },
};
