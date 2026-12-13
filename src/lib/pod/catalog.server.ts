import { getSql } from "../db.ts";
import { createCatalogReader, CatalogReadError, type CatalogReader } from "./catalog-reader.server.ts";
import {
  classifyProduct,
  DETAIL_VERSION,
  pricedSummary,
  readAvailability,
  readPrices,
  readVariants,
  REASONS,
  type CatalogPiece,
  type CatalogSummary,
} from "./catalog-rules.ts";
import { isStitched } from "./embroidery.ts";
import { HOUSE_BLANKS, houseBlankByPrintfulId } from "./house-blanks.ts";

export type { CatalogPiece } from "./catalog-rules.ts";

/**
 * Printful's catalog, kept in the database so the All pieces screen and the studio
 * never wait on Printful. `syncCatalog` refreshes it: at most once a day it reads the
 * whole list and decides every product; each run then reads prices, colours and sizes
 * for the printable pieces that are new or more than a week old, as many as fit in
 * the run's time. A piece is shown only once its details have been read.
 */

export type SyncReport = {
  /** Set when the run did nothing. */
  skipped?: "running" | "recent" | "no-key";
  listed: number;
  printfulTotal: number;
  detailed: number;
  shown: number;
  leftOut: number;
  /** Products whose details failed to read this run; they are tried again later. */
  failed?: number;
  error?: string;
};

const DAY = 24 * 60 * 60 * 1000;
// DETAIL_VERSION (catalog-rules.ts) is stamped on each row as `v`. A house piece's row under
// an older version is ignored by printful.ts houseVariants, which reads Printful live instead;
// still, after a bump, let a sync finish (every house row at the new `v`) before live mode or
// MIXED_LIVE is switched on, or each house page view reads Printful live.
const LIST_EVERY = 20 * 60 * 60 * 1000;
const DETAIL_EVERY = 7 * DAY;
const MIN_GAP = 30 * 60 * 1000;
const LOCK = 10 * 60 * 1000;

type Row = {
  product_id: string;
  name: string;
  type: string;
  piece_group: string;
  printable: boolean;
  reason: string;
  summary_json: string | null;
  detail_json: string | null;
  listed_at: string | Date;
  detailed_at: string | Date | null;
};

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** A reader with the shop's Printful key, or null when the key is missing. */
export function catalogReaderFromEnv(
  env: Record<string, string | undefined> = process.env,
  deadline?: number,
): CatalogReader | null {
  const apiKey = env.PRINTFUL_API_KEY?.trim();
  return apiKey ? createCatalogReader({ apiKey, deadline }) : null;
}

/* ------------------------------------------------------------- reading */

/** A printable piece with its details, or null when the studio can't make it. */
export async function catalogPiece(productId: string): Promise<CatalogPiece | null> {
  if (!/^\d{1,9}$/.test(productId)) return null;
  const sql = await getSql();
  const rows = await sql<Row>`
    select * from pod_catalog where product_id = ${productId} and printable and detail_json is not null
  `;
  const piece = parse<CatalogPiece>(rows[0]?.detail_json ?? null);
  return piece && piece.variants.length > 0 ? piece : null;
}

/** The catalog product a Printful variant belongs to, among the pieces the studio can make. */
export async function pieceForVariant(variantId: string): Promise<string | null> {
  if (!/^\d{1,12}$/.test(variantId)) return null;
  const sql = await getSql();
  const rows = await sql<{ product_id: string }>`
    select product_id from pod_catalog
    where printable and detail_json is not null
      and (detail_json::jsonb -> 'variants') @> ${JSON.stringify([{ id: variantId }])}::jsonb
    limit 1
  `;
  return rows[0]?.product_id ?? null;
}

/** Every piece the studio can make, with prices, in name order. */
export async function listPieces(): Promise<CatalogSummary[]> {
  const sql = await getSql();
  const rows = await sql<{ detail_json: string }>`
    select detail_json from pod_catalog where printable and detail_json is not null order by name
  `;
  return rows.flatMap((row) => {
    const piece = parse<CatalogPiece>(row.detail_json);
    return piece && piece.variants.length > 0 ? [piece.summary] : [];
  });
}

export type CatalogStatus = {
  listedAt: string | null;
  lastRunAt: string | null;
  printfulTotal: number;
  shown: number;
  /** Printable, but its prices and sizes have not been read yet. */
  waiting: number;
  leftOut: { reason: string; count: number; names: string[] }[];
  lastReport: SyncReport | null;
};

/** How the catalog stands, and why each left-out piece is left out. */
export async function catalogStatus(): Promise<CatalogStatus> {
  const sql = await getSql();
  const [state] = await sql<{ listed_at: string | Date | null; last_run_at: string | Date | null; printful_total: number; last_report: string | null }>`
    select listed_at, last_run_at, printful_total, last_report from pod_catalog_state where id = 1
  `;
  const counts = await sql<{ shown: number; waiting: number }>`
    select
      count(*) filter (where printable and detail_json is not null)::int as shown,
      count(*) filter (where printable and detail_json is null)::int as waiting
    from pod_catalog
  `;
  const left = await sql<{ reason: string; name: string; product_id: string }>`
    select reason, name, product_id from pod_catalog where not printable order by reason, name
  `;
  // House hats are sold as stitched pieces. They are not missing from the catalog.
  // Other house blanks that cannot be printed stay on the list with their reason.
  const houseHats = new Set(
    HOUSE_BLANKS.filter((blank) => blank.technique === "embroidery").map((blank) => String(blank.printfulId)),
  );
  const byReason = new Map<string, string[]>();
  for (const row of left) {
    if (houseHats.has(String(row.product_id))) continue;
    byReason.set(row.reason, [...(byReason.get(row.reason) ?? []), row.name]);
  }
  const iso = (value: string | Date | null | undefined) => (value ? new Date(value).toISOString() : null);
  return {
    listedAt: iso(state?.listed_at),
    lastRunAt: iso(state?.last_run_at),
    printfulTotal: Number(state?.printful_total ?? 0),
    shown: Number(counts[0]?.shown ?? 0),
    waiting: Number(counts[0]?.waiting ?? 0),
    leftOut: [...byReason.entries()]
      .map(([reason, names]) => ({ reason, count: names.length, names }))
      .sort((a, b) => b.count - a.count),
    lastReport: parse<SyncReport>(state?.last_report ?? null),
  };
}

/* ------------------------------------------------------------- syncing */

async function counts(): Promise<{ shown: number; leftOut: number }> {
  const sql = await getSql();
  const rows = await sql<{ shown: number; left_out: number }>`
    select
      count(*) filter (where printable and detail_json is not null)::int as shown,
      count(*) filter (where not printable)::int as left_out
    from pod_catalog
  `;
  return { shown: Number(rows[0]?.shown ?? 0), leftOut: Number(rows[0]?.left_out ?? 0) };
}

/** Reads Printful's whole list and decides every product. True when the list was read to the end. */
async function readList(reader: CatalogReader, now: Date, report: SyncReport): Promise<boolean> {
  const sql = await getSql();
  let total = Infinity;
  for (let offset = 0; offset < total && offset < 5000; offset += 100) {
    const page = await reader.listPage(offset, 100);
    total = page.total || 0;
    report.printfulTotal = total;
    if (page.items.length === 0) break;
    for (const item of page.items) {
      const verdict = classifyProduct(item);
      if (!verdict) continue;
      report.listed += 1;
      const summary = verdict.summary ? JSON.stringify(verdict.summary) : null;
      await sql`
        insert into pod_catalog (product_id, name, type, piece_group, printable, reason, summary_json, listed_at)
        values (
          ${verdict.id}, ${verdict.name}, ${verdict.type}, ${verdict.summary?.group ?? ""},
          ${verdict.printable}, ${verdict.reason}, ${summary}, ${now}
        )
        on conflict (product_id) do update set
          name = excluded.name,
          type = excluded.type,
          piece_group = excluded.piece_group,
          printable = excluded.printable,
          reason = excluded.reason,
          listed_at = excluded.listed_at,
          -- A changed listing gets its details read again on this run or the next.
          detailed_at = case when pod_catalog.summary_json is distinct from excluded.summary_json then null else pod_catalog.detailed_at end,
          detail_json = case when excluded.printable then pod_catalog.detail_json else null end,
          summary_json = excluded.summary_json
      `;
    }
  }
  return report.listed > 0 && report.listed >= Math.min(total, 5000) * 0.9;
}

/** Reads prices, colours and sizes for one printable piece. */
async function readDetail(reader: CatalogReader, productId: string, base: CatalogSummary, now: Date): Promise<void> {
  const sql = await getSql();
  const prices = readPrices(await reader.prices(productId));
  // A house top keeps its stitched spots' areas and prices, which the studio offers by hand.
  const stitched = (houseBlankByPrintfulId(productId)?.placements ?? []).filter(isStitched).map((spot) => spot.placement);
  const listed = readVariants(await reader.variants(productId), prices, base.spots, stitched);
  const stock = listed.length > 0 ? await reader.availability(productId) : [];
  const house = houseBlankByPrintfulId(productId);
  const inStock = readAvailability(stock);
  const stitchStock = house && stitched.length > 0 ? readAvailability(stock, "embroidery") : null;
  const variants = listed.flatMap((variant) => {
    const printed = inStock.has(variant.id);
    const sewn = stitchStock?.has(variant.id) ?? false;
    if (!printed && !sewn) return [];
    // A size Printful cannot stitch keeps its printed spots and drops the stitched ones.
    // A size Printful can stitch but not print keeps the stitched spots.
    const areas = variant.areas.filter((area) => {
      const stitchedArea = area.placement.startsWith("embroidery_");
      if (stitchedArea) return stitchStock == null || sewn;
      return printed;
    });
    // A size Printful cannot stitch leaves the stitchable set, so one unavailable size
    // does not drop the stitched spot from every other size.
    if (stitchStock != null && !sewn) {
      const { stitchCents: _unavailable, ...rest } = variant;
      return [{ ...rest, areas }];
    }
    return [{ ...variant, areas }];
  });
  if (variants.length === 0) {
    const reason = listed.length === 0 ? REASONS.noVariants : REASONS.soldOut;
    await sql`
      update pod_catalog set printable = false, reason = ${reason}, detail_json = null, detailed_at = ${now}
      where product_id = ${productId}
    `;
    return;
  }
  const summary = pricedSummary(base, prices, variants);
  if (summary.spots.length === 0) {
    await sql`
      update pod_catalog set printable = false, reason = ${REASONS.noSpots}, detail_json = null, detailed_at = ${now}
      where product_id = ${productId}
    `;
    return;
  }
  const stitchSpotCents = Object.fromEntries(stitched.flatMap((key) => {
    const cents = prices.stitchSpots.get(key);
    return cents == null ? [] : [[key, cents]];
  }));
  const detail: CatalogPiece & { v: number } = {
    summary,
    variants,
    ...(stitched.length > 0 ? { stitchSpotCents } : {}),
    v: DETAIL_VERSION,
  };
  await sql`
    update pod_catalog set detail_json = ${JSON.stringify(detail)}, detailed_at = ${now}
    where product_id = ${productId}
  `;
}

/**
 * One refresh. Safe to call from a schedule, a button or a page: it refuses to run
 * twice at once, waits half an hour between runs unless forced, and stops reading
 * details when the deadline is near so it always finishes inside the function's time.
 */
export async function syncCatalog(options: {
  reader: CatalogReader | null;
  now?: Date;
  force?: boolean;
  /** Most pieces to read details for in this run. */
  detailBudget?: number;
  /** Clock time the detail reads must stop by, in ms since the epoch. */
  deadline?: number;
}): Promise<SyncReport> {
  const report: SyncReport = { listed: 0, printfulTotal: 0, detailed: 0, shown: 0, leftOut: 0 };
  if (!options.reader) return { ...report, ...(await counts()), skipped: "no-key" };
  const reader = options.reader;
  const now = options.now ?? new Date();
  const deadline = options.deadline ?? Date.now() + 200_000;
  const sql = await getSql();

  await sql`insert into pod_catalog_state (id) values (1) on conflict (id) do nothing`;
  const earliest = new Date(now.getTime() - (options.force ? 0 : MIN_GAP));
  const locked = await sql<{ listed_at: string | Date | null }>`
    update pod_catalog_state set lock_until = ${new Date(now.getTime() + LOCK)}
    where id = 1
      and (lock_until is null or lock_until < ${now})
      and (last_run_at is null or last_run_at <= ${earliest})
    returning listed_at
  `;
  if (locked.length === 0) {
    const [state] = await sql<{ lock_until: string | Date | null }>`select lock_until from pod_catalog_state where id = 1`;
    const running = state?.lock_until != null && new Date(state.lock_until) > now;
    return { ...report, ...(await counts()), skipped: running ? "running" : "recent" };
  }

  try {
    const listedAt = locked[0]?.listed_at ? new Date(locked[0].listed_at) : null;
    if (options.force || !listedAt || now.getTime() - listedAt.getTime() > LIST_EVERY) {
      const complete = await readList(reader, now, report);
      if (complete) {
        // Whatever Printful no longer lists can't be ordered any more.
        await sql`
          update pod_catalog set printable = false, reason = ${REASONS.gone}, detail_json = null
          where listed_at < ${now}
        `;
        await sql`update pod_catalog_state set listed_at = ${now}, printful_total = ${report.printfulTotal} where id = 1`;
      }
    }

    const stale = new Date(now.getTime() - DETAIL_EVERY);
    const due = await sql<Pick<Row, "product_id" | "summary_json">>`
      select product_id, summary_json from pod_catalog
      where printable and (
        detail_json is null or detailed_at is null or detailed_at < ${stale}
        or (detail_json::jsonb ->> 'v') is distinct from ${String(DETAIL_VERSION)}
      )
      order by (detail_json is not null), detailed_at nulls first, product_id
      limit ${options.detailBudget ?? 150}
    `;
    for (const row of due) {
      if (Date.now() > deadline) break;
      const base = parse<CatalogSummary>(row.summary_json);
      if (!base) continue;
      try {
        await readDetail(reader, row.product_id, base, now);
        report.detailed += 1;
      } catch (error) {
        if (error instanceof CatalogReadError && error.status === 404) {
          await sql`update pod_catalog set printable = false, reason = ${REASONS.gone}, detail_json = null where product_id = ${row.product_id}`;
          continue;
        }
        // A bad key or Printful asking to slow down affects every product, so the run stops.
        if (error instanceof CatalogReadError && (error.status === 401 || error.status === 403 || error.status === 429)) throw error;
        // Anything else is this product's trouble: note it, send it to the back of the
        // queue and carry on, so one broken product never blocks the rest. Its time is set
        // just past stale, so it stays due and is tried again on the next run, after the rest.
        report.failed = (report.failed ?? 0) + 1;
        console.error("catalog detail", row.product_id, error);
        await sql`update pod_catalog set detailed_at = ${new Date(stale.getTime() - 1000)} where product_id = ${row.product_id}`;
      }
    }
  } catch (error) {
    report.error = error instanceof Error ? error.message.slice(0, 300) : "Catalog sync failed";
    console.error("catalog sync", error);
  } finally {
    Object.assign(report, await counts());
    if (!report.error) {
      const { recomputeRetailCents } = await import("../stores/retail.server.ts");
      await recomputeRetailCents(deadline).catch((error: unknown) => {
        console.error("retail recompute", error);
      });
    }
    await sql`
      update pod_catalog_state set lock_until = null, last_run_at = ${now}, last_report = ${JSON.stringify(report)}
      where id = 1
    `;
  }
  return report;
}
