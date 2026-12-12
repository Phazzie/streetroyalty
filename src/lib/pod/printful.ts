import { colorCodeFor, pieceProduct, pieceVariants, type PiecesSource } from "./catalog-product.ts";
import { compareSizes, DETAIL_VERSION, higherPriceRead, pricePaths, readAvailability, readPrices, regionsAgree, sameSize } from "./catalog-rules.ts";
import { isMixed, isStitched, MIXED_LIVE, STITCHED } from "./embroidery.ts";
import { HOUSE_BLANKS, houseAreas, houseBlankByPrintfulId, houseVariantIds, techniqueClashes, type HouseBlank, type HousePlacement } from "./house-blanks.ts";
import { applyMarkup, centsToDecimal, moneyToCents, printfulPriceCents } from "./money.ts";
import { PRINTFUL_WEBHOOK_EVENTS } from "./webhook-events.ts";
import { PublicError } from "../errors.ts";
import { PodError, PRINT_DPI, type CatalogPage, type CatalogPlacement, type CatalogProduct, type CatalogVariant, type DraftOrderRequest, type FileUpload, type MockupRequest, type MockupResult, type PodProvider, type PrintArea, type ProviderOrder, type Recipient, type ShippingItem, type ShippingRate, type SyncProductInput, type SyncedProduct, type UploadedFile, type WebhookRegistration } from "./types.ts";

type FetchLike = typeof fetch;

export type PrintfulClientOptions = {
  apiKey: string;
  storeId?: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
  /** Poll budget for mockup tasks. Tests pass a zero delay. */
  mockupPoll?: { attempts: number; delayMs: number };
  markup?: number;
  /**
   * Catalog product ids the studio lists, in order. Defaults to the house
   * pieces: the products the studio knows how to make.
   */
  catalog?: readonly string[];
  /** Synced Printful pieces beyond the house blanks, read from the shop's own copy of the catalog. */
  pieces?: PiecesSource;
  /** One try's time limit, in ms (15 s). Placing, confirming and mockup tasks get 25 s. */
  timeoutMs?: number;
  /** The slower calls' limit, in ms. Defaults to 25 s, or 5/3 of `timeoutMs` when that is set. */
  slowTimeoutMs?: number;
  /** Pause before retrying a 5xx, network error or timeout, plus up to half again. Tests pass 0. */
  retryDelayMs?: number;
  /** The longest a 429's Retry-After is waited out, in ms, across one call. Longer gives up at once. */
  maxRetryAfterMs?: number;
  /** Whether a house top may be printed and stitched at once. Defaults to `MIXED_LIVE`; only tests pass it. */
  mixed?: boolean;
};

/** The products the studio sells on Printful. */
export function studioCatalog(): readonly string[] {
  return HOUSE_BLANKS.map((blank) => String(blank.printfulId));
}

const DEFAULT_POLL = { attempts: 4, delayMs: 1200 };

type Envelope = {
  data?: unknown;
  result?: unknown;
  paging?: { total?: number; offset?: number; limit?: number };
  error?: { message?: string; reason?: string };
  secret_key?: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : value != null && typeof value !== "object" ? String(value) : fallback;
}

/** A colour the studio can show as a swatch: Printful named it and gave a hex. */
function realColour(name: string, hex: string): boolean {
  return Boolean(name) && name !== "Default" && /^#[0-9a-f]{6}$/i.test(hex);
}

/**
 * The hand spots offered only where Printful's live data allows: the neck labels, and every
 * stitched spot.
 */
function gated(spot: HousePlacement): boolean {
  return /^label_/.test(spot.placement) || isStitched(spot);
}

/**
 * Whether Printful's live listing of a gated spot lets the studio make it: its own technique
 * (DTG for a label), from one file. The inside label also needs Printful's own label
 * ("native") as an option, since an order sends no label options and so relies on that default.
 */
function livePrintable(placement: string, wanted: string, listed: Record<string, unknown> | undefined): boolean {
  if (!listed) return false;
  const technique = text(listed.technique ?? listed.technique_key).toLowerCase();
  if (technique !== wanted) return false;
  const layers = asArray(listed.layers).map((layer) => text(asRecord(layer)?.type));
  if (layers.length > 0 && !layers.includes("file")) return false;
  if (placement !== "label_inside") return true;
  return asArray(listed.placement_options).some((entry) => {
    const option = asRecord(entry);
    return text(option?.name) === "inside_label_type" && asArray(option?.values).some((value) => text(value) === "native");
  });
}

/**
 * Each spot's conflicts, kept to the spots offered and made symmetric: Printful prints
 * only one of a pair, whichever side lists it. Left out when a spot has none.
 */
function withConflicts<T extends { placement: string; conflicts?: string[] }>(
  spots: T[],
  listed: (placement: string) => readonly string[],
): T[] {
  const keys = spots.map((spot) => spot.placement);
  const pairs = new Set<string>();
  for (const key of keys) {
    for (const other of listed(key)) {
      if (other === key || !keys.includes(other)) continue;
      pairs.add(`${key}|${other}`);
      pairs.add(`${other}|${key}`);
    }
  }
  return spots.map((spot) => {
    const { conflicts: _old, ...rest } = spot;
    const conflicts = keys.filter((other) => pairs.has(`${spot.placement}|${other}`));
    return (conflicts.length > 0 ? { ...rest, conflicts } : rest) as T;
  });
}

/**
 * Printful's live prices for a house piece: the embroidery base per variant and surcharge per
 * stitched spot, and each printed spot's price.
 */
type StitchPrices = { variants: Map<string, number>; spots: Map<string, number>; printed: Map<string, number> };

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Which calls may be sent twice after a 5xx, a network error or a timeout. A 429 means Printful
 * did no work, so any call waits out its Retry-After. Everything else is repeated only where a
 * repeat can't make a second order, task, sync product or webhook signing key. Reads not listed
 * are safe; writes not listed are not.
 * - "safe": a quote, the same file for the same URL, an update, or a cancel (a 404 on the
 *   repeat means the first one landed).
 * - "draft" / "confirm": `createDraftOrder` and `confirmOrder` ask Printful what happened first.
 * - "never": a mockup task (its poll copes), a webhook registration (each makes a new signing
 *   key), a new sync product.
 */
type RetryRule = { method: string; path: RegExp; retry: "safe" | "draft" | "confirm" | "never"; slow?: boolean; goneIsDone?: boolean };

const RETRY_RULES: readonly RetryRule[] = [
  { method: "POST", path: /^\/v2\/orders$/, retry: "draft", slow: true },
  { method: "POST", path: /^\/v2\/orders\/[^/]+\/confirmation$/, retry: "confirm", slow: true },
  { method: "DELETE", path: /^\/v2\/orders\/[^/]+$/, retry: "safe", goneIsDone: true },
  { method: "POST", path: /^\/v2\/shipping-rates$/, retry: "safe" },
  { method: "POST", path: /^\/v2\/files$/, retry: "safe" },
  { method: "PUT", path: /^\/store\/products\/[^/]+$/, retry: "safe" },
  { method: "POST", path: /^\/v2\/mockup-tasks$/, retry: "never", slow: true },
  { method: "POST", path: /^\/v2\/webhooks$/, retry: "never" },
  { method: "POST", path: /^\/store\/products$/, retry: "never" },
];

function retryRule(method: string, path: string): RetryRule {
  const bare = path.split("?")[0] ?? path;
  const listed = RETRY_RULES.find((rule) => rule.method === method && rule.path.test(bare));
  if (listed) return listed;
  return { method, path: /.*/, retry: method === "GET" ? "safe" : "never" };
}

/** The default time limits, in ms. */
export const PRINTFUL_LIMITS = { timeoutMs: 15_000, slowTimeoutMs: 25_000, retryDelayMs: 750, maxRetryAfterMs: 10_000 };

/**
 * The longest `confirmOrder` can take, and then the one read the order flow makes after a
 * failed confirm: a send (two tries around a 429 wait), a read-back (three tries, the 429 waits
 * and one retry pause), a second send, a second read-back, and that read. The print claim must
 * hold longer than this, or a second paid signal could confirm the same order beside it.
 */
export function confirmWorstMs(limits = PRINTFUL_LIMITS): number {
  const send = 2 * limits.slowTimeoutMs + limits.maxRetryAfterMs;
  const read = 3 * limits.timeoutMs + limits.maxRetryAfterMs + 1.5 * limits.retryDelayMs;
  return send + read + send + read + read;
}

/** A failure a repeat might get past: a 5xx, or no answer at all (our 502 and 504). */
function transient(error: unknown): boolean {
  return error instanceof PodError && error.status >= 500;
}

/** Printful v2's statuses for an order it has taken. */
const TAKEN = ["pending", "inreview", "inprocess", "onhold", "partial", "fulfilled"];

/** Printful's status rule for an order it has taken: never a draft, a failed or a canceled one. */
function confirmedStatus(status: string): boolean {
  return status !== "draft" && status !== "failed" && status !== "canceled";
}

/** One printed spot sent for a photo mockup. */
export type PhotoSpot = { placement: string; url: string; area?: PrintArea; technique?: string };

/** Printful's photos of one variant, one or more per printed spot. */
export type PhotoSet = {
  /** Printful's task, to ask again while it is still pending. */
  taskId: string;
  status: "pending" | "completed" | "failed";
  photos: { placement: string; url: string }[];
  error?: string;
};

export type PrintfulProvider = PodProvider & {
  /** Every printed spot of one variant in one mockup task, so the photos show the whole piece. */
  createPhotoSet(input: {
    productId: string;
    variantId: string;
    technique: string;
    spots: PhotoSpot[];
  }): Promise<PhotoSet>;
  getPhotoSet(taskId: string): Promise<PhotoSet>;
};

export function createPrintfulProvider(options: PrintfulClientOptions): PrintfulProvider {
  const baseUrl = (options.baseUrl ?? "https://api.printful.com").replace(/\/$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const markup = options.markup ?? 2.2;
  const poll = options.mockupPoll ?? DEFAULT_POLL;
  const mixed = options.mixed ?? MIXED_LIVE;

  const timeoutMs = options.timeoutMs ?? PRINTFUL_LIMITS.timeoutMs;
  const slowTimeoutMs =
    options.slowTimeoutMs ?? (options.timeoutMs ? Math.round((options.timeoutMs * 5) / 3) : PRINTFUL_LIMITS.slowTimeoutMs);
  const retryDelayMs = options.retryDelayMs ?? PRINTFUL_LIMITS.retryDelayMs;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? PRINTFUL_LIMITS.maxRetryAfterMs;

  /**
   * One Printful call, with a time limit and the retry its rule allows (see RETRY_RULES). A read
   * may wait out two 429s, as a product page fires a burst of reads; anything else one. A 5xx,
   * network error or timeout is repeated once where the rule says "safe".
   */
  async function request(path: string, init?: { method?: string; body?: unknown }): Promise<Envelope> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.apiKey}`,
      Accept: "application/json",
    };
    if (options.storeId) headers["X-PF-Store-Id"] = options.storeId;
    let body: string | undefined;
    if (init?.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.body);
    }
    const method = init?.method ?? "GET";
    const rule = retryRule(method, path);
    const limit = rule.slow ? slowTimeoutMs : timeoutMs;
    const tries = method === "GET" ? 3 : 2;
    let waited = 0;
    let repeated = false;
    for (let attempt = 1; ; attempt += 1) {
      let failure: PodError;
      try {
        const response = await fetchImpl(`${baseUrl}${path}`, { method, headers, body, signal: AbortSignal.timeout(limit) });
        if (response.status === 429) {
          const header = response.headers.get("retry-after");
          const seconds = header === null ? Number.NaN : Number(header);
          const wait = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 2000;
          await response.text().catch(() => "");
          if (attempt < tries && waited + wait <= maxRetryAfterMs) {
            waited += wait;
            await sleep(wait);
            continue;
          }
          // Shoppers never wait out a long lockout: give up now and say the printer is busy.
          throw new PodError("Printful asked to slow down", 429);
        }
        const raw = await response.text();
        let json: Envelope = {};
        let parsed = true;
        if (raw) {
          try {
            json = JSON.parse(raw) as Envelope;
          } catch {
            parsed = false;
          }
        }
        if (response.ok && parsed) return json;
        // The repeat of a cancel found nothing to cancel: the first one landed.
        if (response.status === 404 && repeated && rule.goneIsDone) return {};
        if (!parsed) {
          failure = new PodError(`Printful returned a non-JSON response (${response.status})`, response.status);
        } else {
          const record = asRecord(json.error) ?? asRecord(json);
          const message =
            text(record?.message) ||
            text(record?.reason) ||
            text(record?.error) ||
            `Printful error ${response.status}`;
          failure = new PodError(message, response.status);
        }
      } catch (error) {
        if (error instanceof PodError) throw error;
        const name = (error as { name?: unknown } | null)?.name;
        failure =
          name === "TimeoutError" || name === "AbortError"
            ? new PodError("Printful did not answer in time", 504)
            : new PodError(`Printful request failed: ${error instanceof Error ? error.message : "network error"}`, 502);
      }
      if (rule.retry !== "safe" || repeated || attempt >= tries || !transient(failure)) throw failure;
      repeated = true;
      await sleep(retryDelayMs * (1 + Math.random() * 0.5));
    }
  }

  /** Printful's order for one of ours, by the external id we sent; null when it has none. */
  async function orderByExternalId(externalId: string): Promise<unknown | null> {
    try {
      return payloadOf(await request(`/v2/orders/@${encodeURIComponent(externalId)}`));
    } catch (error) {
      if (error instanceof PodError && error.status === 404) return null;
      throw error;
    }
  }

  /**
   * After a confirmation that got no clear answer, what Printful's own record says: confirmed
   * (by the same rule as getOrder), still a draft (null: send it again), or neither, which
   * throws `original`. A record that can't be read throws `original` too.
   */
  async function confirmedSince(orderId: string, original: unknown): Promise<ProviderOrder | null> {
    let raw: unknown;
    try {
      raw = payloadOf(await request(`/v2/orders/${encodeURIComponent(orderId)}`));
    } catch {
      throw original;
    }
    const status = text(asRecord(raw)?.status);
    if (status === "draft") return null;
    // Only a status Printful uses for an order it has taken; an empty or new one proves nothing.
    if (!TAKEN.includes(status)) throw original;
    return mapOrder(raw, true);
  }

  function payloadOf(envelope: Envelope): unknown {
    if (envelope.data !== undefined) return envelope.data;
    if (envelope.result !== undefined) return envelope.result;
    return envelope;
  }

  function mapVariant(raw: Record<string, unknown>, productId: string, priceCents: number | null, currency: string): CatalogVariant {
    const listed = asArray(raw.placement_dimensions).map((entry) => {
      const area = asRecord(entry);
      if (!area) return null;
      const widthIn = Number(area.width);
      const heightIn = Number(area.height);
      if (!Number.isFinite(widthIn) || !Number.isFinite(heightIn)) return null;
      const spec: PrintArea = {
        placement: text(area.placement, "front"),
        widthIn,
        heightIn,
        dpi: PRINT_DPI,
      };
      return spec;
    }).filter((area): area is PrintArea => area !== null);
    // One area per placement, where it first appears. Printful lists the inside label five
    // times (one 2.5 x 0.94 strip, four 2.5 x 2.5 squares); the smallest is its own label strip.
    const areas: PrintArea[] = [];
    for (const area of listed) {
      const at = areas.findIndex((item) => item.placement === area.placement);
      if (at < 0) areas.push(area);
      else if (area.heightIn < areas[at]!.heightIn) areas[at] = area;
    }
    const wholesale = priceCents;
    const color = text(raw.color, "Default");
    return {
      id: text(raw.id),
      productId,
      name: text(raw.name, "Variant"),
      size: text(raw.size, "One size"),
      color,
      // The same colour key the sandbox and synced pieces carry, so size pickers and the
      // bag can tell colours apart on every printer.
      colorCode: colorCodeFor(color),
      colorHex: text(raw.color_code, "#111111"),
      wholesaleCents: wholesale,
      retailCents: wholesale == null ? null : applyMarkup(wholesale, markup),
      currency,
      printAreas: areas,
      imageUrl: text(raw.image) || undefined,
      inStock: raw.in_stock !== false && raw.available !== false,
    };
  }

  function collectPrices(node: unknown, into: Map<string, { technique: string; cents: number }[]>): void {
    if (Array.isArray(node)) {
      for (const entry of node) collectPrices(entry, into);
      return;
    }
    const record = asRecord(node);
    if (!record) return;
    const id = record.id ?? record.catalog_variant_id;
    if ((typeof id === "number" || typeof id === "string") && Array.isArray(record.techniques)) {
      const prices = record.techniques.flatMap((entry) => {
        const technique = asRecord(entry);
        if (!technique) return [];
        const cents = printfulPriceCents(technique);
        if (cents == null) return [];
        return [{ technique: text(technique.technique_key ?? technique.technique, "dtg"), cents }];
      });
      if (prices.length > 0) into.set(String(id), prices);
    }
    for (const value of Object.values(record)) {
      if (value && typeof value === "object") collectPrices(value, into);
    }
  }

  function priceFor(
    prices: Map<string, { technique: string; cents: number }[]>,
    variantId: string,
    technique?: string,
    exact = false,
  ): number | null {
    const list = prices.get(variantId);
    if (!list || list.length === 0) return null;
    if (technique) {
      const match = list.find((item) => item.technique === technique);
      if (match) return match.cents;
      if (exact) return null;
    }
    return list[0]?.cents ?? null;
  }

  function mapProduct(raw: Record<string, unknown>, variants: CatalogVariant[] = []): CatalogProduct {
    const techniques = asArray(raw.techniques).map((entry) => {
      const technique = asRecord(entry);
      return {
        key: text(technique?.key ?? technique?.technique_key, "dtg"),
        title: text(technique?.display_name ?? technique?.technique_display_name, "Print"),
        isDefault: technique?.is_default === true,
      };
    });
    const placements = asArray(raw.placements).map((entry) => {
      const placement = asRecord(entry);
      return {
        placement: text(placement?.placement ?? placement?.id, "front"),
        technique: text(placement?.technique ?? placement?.technique_key, techniques.find((item) => item.isDefault)?.key ?? techniques[0]?.key ?? "dtg"),
        title: text(placement?.title ?? placement?.placement, "Print"),
      };
    });
    const id = text(raw.id);
    // A house piece offers only the spots the studio can make, with the surcharge Printful
    // adds for each one. A label or a stitched spot only when Printful lists it live.
    const house = houseBlankByPrintfulId(id);
    const clashes = house ? techniqueClashes(house) : null;
    const live = new Map<string, Record<string, unknown>>();
    for (const entry of asArray(raw.placements)) {
      const placement = asRecord(entry);
      const key = text(placement?.placement ?? placement?.id);
      if (placement && key && !live.has(key)) live.set(key, placement);
    }
    const offered: CatalogPlacement[] = house
      ? withConflicts(
          house.placements
            .filter(
              (spot) =>
                !gated(spot) ||
                livePrintable(spot.placement, spot.technique ?? house.technique, live.get(spot.placement)),
            )
            .map((spot) => ({
              placement: spot.placement,
              technique: spot.technique ?? house.technique,
              title: spot.title,
              ...(spot.extraCents > 0
                ? {
                    extraRetailCents: applyMarkup(spot.extraCents, markup),
                    extraWholesaleCents: spot.extraCents,
                  }
                : {}),
            })),
          // Printful's live list, never less than the hand list. Until mixing is live, a
          // piece is printed or stitched, never both.
          (key) => [
            ...asArray(live.get(key)?.conflicting_placements).map((other) => text(other)),
            ...(house.placements.find((spot) => spot.placement === key)?.conflicts ?? []),
            ...(mixed ? [] : (clashes?.[key] ?? [])),
          ],
        )
      : placements;
    return withMix(house, {
      id,
      name: text(raw.name, "Untitled product"),
      // Printful calls the hoodie a T-SHIRT and the hat EMBROIDERY; the studio draws by type.
      type: house ? house.type : text(raw.type, "Apparel"),
      brand: text(raw.brand) || undefined,
      description: text(raw.description),
      imageUrl: text(raw.image) || undefined,
      discontinued: raw.is_discontinued === true,
      techniques: house ? houseTechniques(house, offered, techniques) : techniques,
      placements: offered,
      colors: asArray(raw.colors).map((entry) => {
        const color = asRecord(entry);
        return { name: text(color?.name, "Color"), hex: text(color?.value ?? color?.color_code, "#111111") };
      }),
      sizes: asArray(raw.sizes).map((size) => text(size)).filter(Boolean),
      variants,
    });
  }

  /**
   * A house top offering printed and stitched spots carries the mix charge, once mixing is
   * live. Anything else carries none.
   */
  function withMix(house: HouseBlank | null, product: CatalogProduct): CatalogProduct {
    const { mixedExtraRetailCents: _retail, mixedExtraWholesaleCents: _wholesale, ...rest } = product;
    if (!mixed || !house?.mixCents || !isMixed(rest.placements.map((spot) => spot.technique))) return rest;
    return { ...rest, mixedExtraRetailCents: applyMarkup(house.mixCents, markup), mixedExtraWholesaleCents: house.mixCents };
  }

  /** The techniques a house piece's spots use, its own first as the default. */
  function houseTechniques(house: HouseBlank, spots: readonly CatalogPlacement[], listed: CatalogProduct["techniques"]) {
    return [...new Set([house.technique, ...spots.map((spot) => spot.technique)])].map((key) => ({
      key,
      title: listed.find((item) => item.key === key)?.title ?? key,
      isDefault: key === house.technique,
    }));
  }

  /**
   * Every page of a list. Printful hands lists out 100 at a time, and a tee alone has
   * 350 variants and over 400 price rows, so reading one page loses most colours.
   */
  async function everyPage(path: string, count: (payload: unknown) => number): Promise<unknown[]> {
    const joiner = path.includes("?") ? "&" : "?";
    const pages: unknown[] = [];
    for (let offset = 0; offset < 2000; offset += 100) {
      const envelope = await request(`${path}${joiner}limit=100&offset=${offset}`);
      const payload = payloadOf(envelope);
      pages.push(payload);
      const total = Number(envelope.paging?.total);
      if (count(payload) < 100 || (Number.isFinite(total) && offset + 100 >= total)) break;
    }
    return pages;
  }

  /**
   * A product's variants and prices. `allPages` reads every page, and is only for the house
   * pieces the shop sells: any other id can arrive from a visitor, so it gets the first page.
   */
  async function loadVariants(
    productId: string,
    technique?: string,
    allPages = false,
  ): Promise<{ variants: CatalogVariant[]; currency: string; named: Set<string>; stitch: StitchPrices }> {
    const base = `/v2/catalog-products/${encodeURIComponent(productId)}`;
    const read = (path: string, count: (payload: unknown) => number) =>
      allPages ? everyPage(path, count) : request(path).then((envelope) => [payloadOf(envelope)]);
    // Both regions' prices as one, the higher of each. If either fails, or comes back empty or
    // short, no prices: the piece can't be bought rather than sell under what Printful bills.
    const [variantPages, priced] = await Promise.all([
      read(`${base}/catalog-variants`, (payload) => asArray(payload).length),
      Promise.all(pricePaths(productId).map((path) => read(path, (payload) => asArray(asRecord(payload)?.variants).length)))
        .then((reads) => (regionsAgree(reads) ? higherPriceRead(reads.flat()) : null))
        .catch(() => null),
    ]);
    const prices = new Map<string, { technique: string; cents: number }[]>();
    collectPrices(priced, prices);
    const listed = readPrices(priced);
    const stitch: StitchPrices = { variants: listed.stitchVariants, spots: listed.stitchSpots, printed: listed.spots };
    const currency = text(priced?.currency, "USD") || "USD";
    const entries = variantPages
      .flatMap(asArray)
      .map((entry) => asRecord(entry))
      .filter((entry): entry is Record<string, unknown> => entry !== null);
    // A house piece (read over every page) takes only its own technique's price: another
    // technique's, such as a hat's DTF film, is not what Printful charges for the piece.
    const variants = entries.map((entry) =>
      mapVariant(entry, productId, priceFor(prices, text(entry.id), technique, allPages), currency),
    );
    // Variants Printful gave a real colour name and code, before mapVariant fills in stand-ins.
    const named = new Set(entries.filter((entry) => realColour(text(entry.color), text(entry.color_code))).map((entry) => text(entry.id)));
    return { variants, currency, named, stitch };
  }

  /**
   * A house piece's sizes and colours. Read from the shop's synced copy of the catalog when
   * it has the piece: that copy has every page, real prices and real US stock, and costs no
   * Printful call. A hand-listed size the copy leaves out is out of stock there, so it stays
   * on the picker as sold out. Without the copy, every page is read live, with Printful's US
   * availability list. Either way every other colour and size Printful can print and sell is
   * offered too, so a piece on one still opens.
   */
  async function houseVariants(
    house: HouseBlank,
    productId: string,
  ): Promise<{ variants: CatalogVariant[]; stitch: StitchPrices }> {
    // A copy read under older rules (older prices) is passed over until the sync reads it again.
    const synced = await syncedPiece(productId);
    const piece = synced?.v === DETAIL_VERSION ? synced : null;
    if (piece) {
      const stitch: StitchPrices = {
        variants: new Map(piece.variants.flatMap((row) => (row.stitchCents == null ? [] : [[row.id, row.stitchCents]]))),
        spots: new Map(Object.entries(piece.stitchSpotCents ?? {})),
        printed: new Map(piece.summary.spots.flatMap((spot) => (spot.extraCents == null ? [] : [[spot.placement, spot.extraCents]]))),
      };
      const rows = pieceVariants(piece, markup);
      const synced = new Map(rows.map((variant) => [variant.id, variant]));
      const named = new Set(piece.variants.filter((row) => realColour(row.color, row.hex)).map((row) => row.id));
      const areas = houseAreas(house);
      const hand = house.colors.map((color) =>
        Object.entries(color.variants).map(([size, known]): CatalogVariant => {
          const found = synced.get(String(known.id));
          if (found) return found;
          return {
            id: String(known.id),
            productId,
            name: `${house.name} / ${color.name} / ${size}`,
            size,
            color: color.name,
            colorCode: colorCodeFor(color.name),
            colorHex: color.hex,
            wholesaleCents: known.cents,
            retailCents: applyMarkup(known.cents, markup),
            currency: "USD",
            printAreas: areas,
            inStock: false,
          };
        }),
      );
      return { variants: everyColour(house, hand, rows, named), stitch };
    }
    const loaded = await loadVariants(productId, house.technique, true);
    const byId = new Map(loaded.variants.map((variant) => [variant.id, variant]));
    const hand = house.colors.map((color) =>
      Object.values(color.variants).flatMap((known) => byId.get(String(known.id)) ?? []),
    );
    // Printful's variant pages carry no US stock, so the other colours are offered only once
    // the availability list (the one the catalog sync reads) says Printful can make them with
    // the blank's own technique in the USA. If that list can't be read, only the hand-listed
    // colours are offered.
    const inStock = await everyPage(
      `/v2/catalog-products/${encodeURIComponent(productId)}/availability`,
      (payload) => asArray(payload).length,
    )
      .then((pages) => readAvailability(pages.flatMap(asArray), house.technique))
      .catch(() => new Set<string>());
    const sellable = loaded.variants.filter(
      (variant) => variant.inStock && variant.wholesaleCents != null && inStock.has(variant.id),
    );
    return { variants: everyColour(house, hand, sellable, loaded.named), stitch: loaded.stitch };
  }

  /**
   * The hand-listed colours first, then every other colour in `rows` with a real name and
   * hex, each colour's sizes small to big. A hand-listed size keeps its own id, so saved
   * sandbox pieces still map to it, and is never listed twice under another name or id.
   */
  function everyColour(
    house: HouseBlank,
    hand: CatalogVariant[][],
    rows: readonly CatalogVariant[],
    named: ReadonlySet<string>,
  ): CatalogVariant[] {
    const listed = new Set(houseVariantIds(house));
    const colours = new Map<string, CatalogVariant[]>(house.colors.map((color, index) => [color.code, hand[index] ?? []]));
    // A row joins a hand-listed colour by its code or its name, so one colour never splits in two.
    const byName = new Map(house.colors.flatMap((color) => [[color.name.trim().toLowerCase(), color.code], [colorCodeFor(color.name), color.code]]));
    for (const row of rows) {
      if (listed.has(row.id)) continue;
      const code = row.colorCode ?? colorCodeFor(row.color);
      const key = byName.get(row.color.trim().toLowerCase()) ?? byName.get(code) ?? code;
      const own = colours.get(key);
      if (!own && !named.has(row.id)) continue;
      if (own?.some((item) => sameSize(item.size, row.size))) continue;
      if (own) own.push(row);
      else colours.set(key, [row]);
    }
    return [...colours.values()].flatMap((sizes) => sizes.sort((a, b) => compareSizes(a.size, b.size)));
  }

  /**
   * The synced copy of a house piece, or null to read Printful live instead. A lookup
   * that fails or stalls is logged and given up on, so a database problem is seen and
   * never holds a product page.
   */
  async function syncedPiece(productId: string) {
    if (!options.pieces) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        console.warn(`[printful] synced catalog lookup for ${productId} took over 4s; reading Printful live`);
        resolve(null);
      }, 4000);
    });
    try {
      return await Promise.race([options.pieces.piece(productId), stalled]);
    } catch (error) {
      console.warn(`[printful] synced catalog lookup for ${productId} failed; reading Printful live`, error);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * A house piece's spots once its variants are read. A gated spot (a label, a stitched
   * spot) is dropped unless every in-stock variant has a print area for it: anything that
   * misses a spot's area falls back to the first one, the front, and a label or a stitch
   * made from a front-sized file would come out wrong.
   *
   * A spot of the piece's own technique costs the larger of the hand surcharge and Printful's
   * live one; a free spot (the front) stays free, as the variant price pays for it.
   *
   * A stitched spot on a printed top is priced so the piece never costs less than Printful
   * charges. We charge the DTG base plus a surcharge a spot; Printful charges its embroidery
   * base plus its surcharge for each spot after the first. So the surcharge is the largest of
   * the hand surcharge, Printful's live one, and the most the embroidery base costs over the
   * DTG base on any in-stock variant Printful stitches. A variant with no embroidery price has
   * lost its stitched print areas (unstitchedSizes), so it doesn't count for a stitched spot:
   * the studio and the cart refuse that size instead. If no in-stock variant has both prices,
   * no stitched spot.
   */
  function liveSpots(
    house: HouseBlank,
    spots: CatalogPlacement[],
    variants: readonly CatalogVariant[],
    stitch: StitchPrices,
  ): CatalogPlacement[] {
    const selling = variants.filter((variant) => variant.inStock);
    // On a printed top, the sizes a stitched spot is offered on are the ones Printful stitches.
    const stitchable =
      house.technique === STITCHED
        ? selling
        : selling.filter((variant) => stitch.variants.has(variant.id) && variant.wholesaleCents != null);
    const sized = (placement: string, among: readonly CatalogVariant[]) =>
      among.length > 0 && among.every((variant) => variant.printAreas.some((area) => area.placement === placement));
    const gaps = stitchable.map((variant) => (stitch.variants.get(variant.id) ?? 0) - (variant.wholesaleCents ?? 0));
    const gap = gaps.length > 0 ? Math.max(...gaps) : null;
    const kept = spots.flatMap((spot) => {
      const hand = house.placements.find((item) => item.placement === spot.placement);
      if (hand && gated(hand) && !sized(spot.placement, spot.technique === STITCHED ? stitchable : selling)) return [];
      if (house.technique === STITCHED || spot.technique !== STITCHED) {
        const own = (spot.technique === STITCHED ? stitch.spots : stitch.printed).get(spot.placement);
        if (!hand?.extraCents || own == null || own <= hand.extraCents) return [spot];
        return [{ ...spot, extraRetailCents: applyMarkup(own, markup), extraWholesaleCents: own }];
      }
      if (gap == null) return [];
      const cents = Math.max(hand?.extraCents ?? 0, stitch.spots.get(spot.placement) ?? 0, gap);
      return [{ ...spot, extraRetailCents: applyMarkup(cents, markup), extraWholesaleCents: cents }];
    });
    if (kept.length === spots.length) return kept;
    return withConflicts(kept, (key) => kept.find((spot) => spot.placement === key)?.conflicts ?? []);
  }

  /**
   * A printed top's sizes Printful gives no embroidery price, or no price at all, lose their
   * stitched print areas, so a stitched spot can't be saved or bought in that size. A stitched blank (a hat) is
   * priced by embroidery already, so it keeps them.
   */
  function unstitchedSizes(house: HouseBlank, variants: CatalogVariant[], stitch: StitchPrices): CatalogVariant[] {
    if (house.technique === STITCHED) return variants;
    return variants.map((variant) =>
      stitch.variants.has(variant.id) && variant.wholesaleCents != null
        ? variant
        : { ...variant, printAreas: variant.printAreas.filter((area) => !isStitched({ placement: area.placement })) },
    );
  }

  /**
   * Where a file sits in its print area, in inches. It fills the area, unless its own shape
   * differs (a file saved before a print size changed): then it is fitted inside, centred,
   * so Printful never stretches it.
   */
  function layerPosition(area: PrintArea | undefined, pixels?: { width: number; height: number }) {
    if (!area) return undefined;
    let width = area.widthIn;
    let height = area.heightIn;
    let top = 0;
    let left = 0;
    const shape = pixels && pixels.width > 0 && pixels.height > 0 ? pixels.width / pixels.height : 0;
    if (shape > 0 && Math.abs(shape / (width / height) - 1) > 0.01) {
      if (shape > width / height) {
        height = width / shape;
        top = (area.heightIn - height) / 2;
      } else {
        width = height * shape;
        left = (area.widthIn - width) / 2;
      }
    }
    const inches = (value: number) => Number(value.toFixed(2));
    return { width: inches(width), height: inches(height), top: inches(top), left: inches(left) };
  }

  function orderItem(item: DraftOrderRequest["items"][number]) {
    return {
      source: "catalog",
      catalog_variant_id: Number(item.variantId),
      external_id: item.externalId,
      quantity: item.quantity,
      retail_price: centsToDecimal(item.retailCents),
      name: item.name,
      // A piece printed on more than one spot sends one file per placement.
      // Each file of a piece both printed and stitched carries its own technique.
      placements: item.files?.length
        ? item.files.map((file) => ({
            placement: file.placement,
            technique: file.technique ?? item.technique,
            layers: [
              file.area
                ? { type: "file", url: file.url, position: layerPosition(file.area, file.pixels) }
                : { type: "file", url: file.url },
            ],
          }))
        : [
            {
              placement: item.placement,
              technique: item.technique,
              layers: [
                {
                  type: "file",
                  url: item.fileUrl,
                  position: layerPosition(item.printArea),
                },
              ],
            },
          ],
    };
  }

  function mapOrder(raw: unknown, confirmed: boolean): ProviderOrder {
    const record = asRecord(raw) ?? {};
    return {
      id: text(record.id),
      externalId: text(record.external_id) || undefined,
      status: text(record.status, confirmed ? "pending" : "draft"),
      confirmed,
    };
  }

  function mapMockup(raw: unknown): MockupResult {
    const records = asArray(raw);
    const record = asRecord(records[0] ?? raw) ?? {};
    const groups = asArray(record.catalog_variant_mockups);
    let mockupUrl = "";
    for (const group of groups) {
      const mockups = asArray(asRecord(group)?.mockups);
      const url = text(asRecord(mockups[0])?.mockup_url);
      if (url) {
        mockupUrl = url;
        break;
      }
    }
    const failures = asArray(record.failure_reasons);
    const failure = text(asRecord(failures[0])?.detail);
    const statusText = text(record.status, "pending");
    const status = statusText === "completed" || statusText === "failed" ? statusText : "pending";
    return {
      id: text(record.id),
      status,
      mockupUrl: mockupUrl || undefined,
      error: failure || undefined,
    };
  }

  function mapPhotos(raw: unknown): PhotoSet {
    const records = asArray(raw);
    const record = asRecord(records[0] ?? raw) ?? {};
    const photos: { placement: string; url: string }[] = [];
    for (const group of asArray(record.catalog_variant_mockups)) {
      for (const entry of asArray(asRecord(group)?.mockups)) {
        const mockup = asRecord(entry);
        const url = text(mockup?.mockup_url);
        if (url) photos.push({ placement: text(mockup?.placement, "front"), url });
      }
    }
    const failure = text(asRecord(asArray(record.failure_reasons)[0])?.detail);
    const statusText = text(record.status, "pending");
    return {
      taskId: text(record.id),
      status: statusText === "completed" || statusText === "failed" ? statusText : "pending",
      photos,
      error: failure || undefined,
    };
  }

  return {
    id: "printful",
    async createPhotoSet(input) {
      if (input.spots.length === 0) throw new PublicError("Put art on a spot first.");
      const envelope = await request("/v2/mockup-tasks", {
        method: "POST",
        body: {
          format: "jpg",
          mockup_width_px: 1000,
          products: [
            {
              source: "catalog",
              catalog_product_id: Number(input.productId),
              catalog_variant_ids: [Number(input.variantId)],
              placements: input.spots.map((spot) => ({
                placement: spot.placement,
                technique: spot.technique ?? input.technique,
                layers: [
                  spot.area
                    ? { type: "file", url: spot.url, position: layerPosition(spot.area) }
                    : { type: "file", url: spot.url },
                ],
              })),
            },
          ],
        },
      });
      let task = mapPhotos(payloadOf(envelope));
      for (let attempt = 0; attempt < poll.attempts && task.status === "pending" && task.taskId; attempt += 1) {
        await sleep(poll.delayMs);
        task = await this.getPhotoSet(task.taskId);
      }
      return task;
    },
    async getPhotoSet(taskId) {
      const task = mapPhotos(
        payloadOf(await request(`/v2/mockup-tasks?id=${encodeURIComponent(taskId)}`)),
      );
      return { ...task, taskId: task.taskId || taskId };
    },
    async listProducts(input) {
      // Only the pieces the studio can make. The full Printful catalog holds
      // hundreds of products the studio has no print files or panels for.
      const limit = input?.limit ?? 24;
      const offset = input?.offset ?? 0;
      const catalog = options.catalog ?? studioCatalog();
      const ids = catalog.slice(offset, offset + limit);
      const records = await Promise.all(
        ids.map(async (id) =>
          asRecord(payloadOf(await request(`/v2/catalog-products/${encodeURIComponent(id)}`))),
        ),
      );
      const products = records
        .filter((entry): entry is Record<string, unknown> => entry !== null)
        .map((entry) => mapProduct(entry))
        .filter((product) => !product.discontinued)
        // No variants are read here, so a top's stitched spots can't be priced: left off.
        .map((product) => {
          const house = houseBlankByPrintfulId(product.id);
          if (!house || house.technique === STITCHED) return product;
          const kept = product.placements.filter((spot) => spot.technique !== STITCHED);
          return withMix(house, {
            ...product,
            techniques: product.techniques.filter((item) => item.key !== STITCHED),
            placements: withConflicts(kept, (key) => kept.find((spot) => spot.placement === key)?.conflicts ?? []),
          });
        });
      return { products, total: catalog.length, offset, limit } satisfies CatalogPage;
    },
    async getProduct(productId) {
      // A synced piece beyond the house blanks: the DTG spots and priced variants the sync read.
      if (options.pieces && !houseBlankByPrintfulId(productId)) {
        const piece = await options.pieces.piece(productId);
        if (piece) return pieceProduct(piece, markup);
      }
      const envelope = await request(`/v2/catalog-products/${encodeURIComponent(productId)}`);
      const raw = asRecord(payloadOf(envelope));
      if (!raw) throw new PodError(`Printful product ${productId} was not found`, 404);
      const product = mapProduct(raw);
      const technique = product.techniques.find((item) => item.isDefault)?.key ?? product.techniques[0]?.key;
      // A house piece keeps to the colours the studio shows in sandbox too.
      const house = houseBlankByPrintfulId(productId);
      if (house) {
        const read = await houseVariants(house, productId);
        const variants = unstitchedSizes(house, read.variants, read.stitch);
        const placements = liveSpots(house, product.placements, variants, read.stitch);
        const techniques = product.techniques.filter(
          (item) => item.key === house.technique || placements.some((spot) => spot.technique === item.key),
        );
        return withMix(house, { ...product, techniques, placements, variants });
      }
      const loaded = await loadVariants(productId, technique);
      return { ...product, variants: loaded.variants };
    },
    async uploadFile(file: FileUpload): Promise<UploadedFile> {
      const envelope = await request("/v2/files", {
        method: "POST",
        body: { url: file.url, filename: file.filename, role: "printfile", visible: false },
      });
      const record = asRecord(payloadOf(envelope)) ?? {};
      return { id: text(record.id), url: text(record.url, file.url), status: text(record.status, "ok") };
    },
    async createMockup(input: MockupRequest): Promise<MockupResult> {
      if (!input.fileUrl) throw new PodError("A public print-file URL is required for Printful mockups", 400);
      const envelope = await request("/v2/mockup-tasks", {
        method: "POST",
        body: {
          format: "jpg",
          mockup_width_px: 1000,
          products: [
            {
              source: "catalog",
              catalog_product_id: Number(input.productId),
              catalog_variant_ids: [Number(input.variantId)],
              placements: [
                {
                  placement: input.placement,
                  technique: input.technique,
                  layers: [
                    {
                      type: "file",
                      url: input.fileUrl,
                      position: layerPosition(input.printArea),
                    },
                  ],
                },
              ],
            },
          ],
        },
      });
      let task = mapMockup(payloadOf(envelope));
      for (let attempt = 0; attempt < poll.attempts && task.status === "pending" && task.id; attempt += 1) {
        await sleep(poll.delayMs);
        task = await this.getMockup(task.id);
      }
      return task;
    },
    async getMockup(taskId) {
      const envelope = await request(`/v2/mockup-tasks?id=${encodeURIComponent(taskId)}`);
      const task = mapMockup(payloadOf(envelope));
      return { ...task, id: task.id || taskId };
    },
    async shippingRates(input: { recipient: Recipient; items: ShippingItem[]; currency: string }) {
      const envelope = await request("/v2/shipping-rates", {
        method: "POST",
        body: {
          recipient: {
            name: input.recipient.name,
            address1: input.recipient.address1,
            address2: input.recipient.address2,
            city: input.recipient.city,
            state_code: input.recipient.stateCode,
            country_code: input.recipient.countryCode,
            zip: input.recipient.zip,
            phone: input.recipient.phone,
            email: input.recipient.email,
          },
          order_items: input.items.map((item) => ({
            source: "catalog",
            catalog_variant_id: Number(item.variantId),
            quantity: item.quantity,
            retail_price: centsToDecimal(item.retailCents),
          })),
          currency: input.currency,
        },
      });
      return asArray(payloadOf(envelope)).flatMap((entry) => {
        const rate = asRecord(entry);
        if (!rate) return [];
        const cents = moneyToCents(rate.rate);
        if (cents == null) return [];
        const mapped: ShippingRate = {
          id: text(rate.shipping, "STANDARD"),
          name: text(rate.shipping_method_name, "Shipping"),
          rateCents: cents,
          currency: text(rate.currency, input.currency),
          minDays: typeof rate.min_delivery_days === "number" ? rate.min_delivery_days : null,
          maxDays: typeof rate.max_delivery_days === "number" ? rate.max_delivery_days : null,
        };
        return [mapped];
      });
    },
    async createDraftOrder(input) {
      const body = {
        external_id: input.externalId,
        shipping: input.shippingMethod,
        recipient: {
          name: input.recipient.name,
          address1: input.recipient.address1,
          address2: input.recipient.address2,
          city: input.recipient.city,
          state_code: input.recipient.stateCode,
          country_code: input.recipient.countryCode,
          zip: input.recipient.zip,
          phone: input.recipient.phone,
          email: input.recipient.email,
        },
        order_items: input.items.map(orderItem),
      };
      // v2 creates drafts. Confirmation is a separate call so unpaid orders never ship.
      const place = async () => mapOrder(payloadOf(await request("/v2/orders", { method: "POST", body })), false);
      try {
        return await place();
      } catch (error) {
        // Printful has no idempotency key. After no clear answer, ask by our own id whether the
        // draft was made before sending it again, so one checkout never makes two drafts.
        if (!transient(error) || !input.externalId) throw error;
        let found: unknown | null;
        try {
          found = await orderByExternalId(input.externalId);
        } catch {
          throw error;
        }
        if (found) return mapOrder(found, false);
        try {
          return await place();
        } catch (second) {
          // A 400 may be Printful refusing an external id the first try already used.
          if (!(second instanceof PodError && second.status === 400)) throw second;
          const late = await orderByExternalId(input.externalId).catch(() => null);
          if (late) return mapOrder(late, false);
          throw second;
        }
      }
    },
    async confirmOrder(orderId) {
      const path = `/v2/orders/${encodeURIComponent(orderId)}/confirmation`;
      const confirm = async () => mapOrder(payloadOf(await request(path, { method: "POST" })), true);
      try {
        return await confirm();
      } catch (error) {
        // Confirming bills the wallet: ask Printful whether it took the order before asking again.
        if (!transient(error)) throw error;
        const already = await confirmedSince(orderId, error);
        if (already) return already;
        try {
          return await confirm();
        } catch (second) {
          if (!(second instanceof PodError && second.status === 409)) throw second;
          const after = await confirmedSince(orderId, second);
          if (after) return after;
          throw second;
        }
      }
    },
    async cancelOrder(orderId) {
      await request(`/v2/orders/${encodeURIComponent(orderId)}`, { method: "DELETE" });
    },
    async getOrder(orderId) {
      const envelope = await request(`/v2/orders/${encodeURIComponent(orderId)}`);
      const order = mapOrder(payloadOf(envelope), false);
      return { ...order, confirmed: confirmedStatus(order.status) };
    },
    async syncProduct(input: SyncProductInput): Promise<SyncedProduct> {
      // Store sync products are still v1. v2 catalog/orders do not manage them yet.
      const body = {
        sync_product: {
          external_id: input.externalId,
          name: input.name,
          thumbnail: input.thumbnailUrl,
        },
        sync_variants: input.variants.map((variant) => ({
          external_id: `${input.externalId}:${variant.catalogVariantId}`,
          variant_id: Number(variant.catalogVariantId),
          retail_price: variant.retailPrice,
          files: variant.files.map((file) => ({ type: file.placement, url: file.url })),
        })),
      };
      const path = input.existingId ? `/store/products/${encodeURIComponent(input.existingId)}` : "/store/products";
      const envelope = await request(path, { method: input.existingId ? "PUT" : "POST", body });
      const record = asRecord(payloadOf(envelope)) ?? {};
      const nested = asRecord(record.sync_product);
      const id = text(nested?.id ?? record.id ?? input.existingId);
      if (!id) throw new PodError("Printful did not return a sync product id", 502);
      return { id };
    },
    async registerWebhooks(url: string): Promise<WebhookRegistration> {
      const events = [...PRINTFUL_WEBHOOK_EVENTS];
      const envelope = await request("/v2/webhooks", {
        method: "POST",
        body: {
          default_url: url,
          events: events.map((type) => ({ type })),
        },
      });
      const record = asRecord(payloadOf(envelope)) ?? asRecord(envelope) ?? {};
      return {
        url,
        events,
        secretHex: text(record.secret_key ?? envelope.secret_key) || undefined,
      };
    },
  };
}
