/**
 * The safety headers the site sends, as Nitro route rules (vite.config.ts). Nitro sets them
 * at runtime on everything its server answers (pages, server functions, sign-in), and writes
 * them into Vercel's routing (`.vercel/output/config.json`) so files Vercel serves straight
 * from its CDN, like /favicon.svg, get them too.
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

/**
 * Nitro writes a header-only Vercel route without `continue`. Vercel only goes on matching
 * past a matched route that has `continue: true`, so without it a request could stop there
 * before reaching the page or the server. vercel.json's own `headers` become the same route
 * with `continue: true`; this makes Nitro's match.
 * Redirects (a status) and rewrites (a dest) are left as they are.
 */
export function continueHeaderRoutes(routes: VercelRoute[]): VercelRoute[] {
  return routes.map((route) =>
    route.headers && !route.handle && route.dest === undefined && route.status === undefined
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
