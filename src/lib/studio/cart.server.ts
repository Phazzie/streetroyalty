import { getSql } from "../db.ts";
import { isHouseMaker } from "../brand/house.ts";
import { isMixed, isStitched, STITCHED, stitchesIn } from "../pod/embroidery.ts";
import { getPodProvider, readPodMode } from "../pod/index.ts";
import type { CatalogProduct } from "../pod/types.ts";
import { isPrintfulPlacementProduct } from "../pod/garment-map.ts";
import { canBuyDesign, imageDimensions, parseRecipient } from "./validate.ts";
import { cartDelta, normalizeCartQuantity } from "./cart-qty.ts";
import type { CartLine } from "./models.ts";
import {
  activePrinter,
  catalogIdFor,
  catalogLookupId,
  findVariant,
  isPlacementBound,
  resolveTemplateId,
} from "./garment-bridge.ts";
import { designSpots, fileUrl, sumCents, type DesignRow } from "./shared.server.ts";
import { spotClashes } from "./print-spots.ts";
import { pricePiece } from "../stores/price.server.ts";
import { fallbackPrintArea } from "./blanks.ts";
import { PublicError } from "../errors.ts";
import { DATA_MARKER, pictureAddress } from "../social/picture.ts";

export const PIECE_NOT_PRINTABLE = "This piece can't be printed right now. Pick another one from All pieces.";

function printerNow() {
  return activePrinter(readPodMode(process.env));
}

/**
 * Refuses a piece the printer cannot make. A piece is ordered only when it is a
 * house blank bound to the printer, or a Printful product the catalog sync found
 * printable. A bare catalog number is not enough.
 */
async function assertOrderable(productId: string): Promise<void> {
  const templateId = resolveTemplateId(productId, printerNow());
  if (templateId) {
    if (!isPlacementBound(printerNow(), templateId)) {
      throw new PublicError("This blank is not bound to the printer yet.");
    }
    return;
  }
  // Beyond the house blanks, only a piece the catalog sync found printable: DTG spots,
  // priced variants, still listed by Printful. Embroidery and all-over pieces never are.
  const { catalogPiece } = await import("../pod/catalog.server.ts");
  if (!(await catalogPiece(productId))) throw new PublicError(PIECE_NOT_PRINTABLE);
  const product = await getPodProvider().getProduct(productId);
  const techniques = product.techniques.map((item) => item.key);
  if (!isPrintfulPlacementProduct(productId, techniques)) throw new PublicError(PIECE_NOT_PRINTABLE);
}

export async function addToCart(userId: string, designId: string, variantId: string): Promise<void> {
  const sql = await getSql();
  const rows = await sql<DesignRow>`select * from designs where id = ${designId}`;
  const design = rows[0];
  if (!design || !canBuyDesign({ ownerId: design.user_id, status: design.status }, userId)) {
    throw new PublicError("That piece is not for sale.");
  }
  const templateId = design.template_id ?? design.product_id;
  await assertOrderable(templateId);
  const printer = printerNow();
  const catalogId = catalogIdFor(printer, templateId, design.provider_catalog_id);
  if (!catalogId) throw new PublicError("This blank is not bound to the printer yet.");
  const product = await getPodProvider().getProduct(catalogId);
  const variant = findVariant(product, printer, variantId);
  const saved = findVariant(product, printer, design.variant_id);
  if (
    !variant ||
    (saved?.colorCode && variant.colorCode && saved.colorCode !== variant.colorCode)
  ) {
    throw new PublicError("Pick a size in this color.");
  }
  if (!variant.inStock) throw new PublicError("That size is out of stock right now. Pick another.");
  const id = crypto.randomUUID();
  await sql`
    insert into cart_items (
      id, user_id, design_id, variant_id, variant_label, quantity, colorway_id,
      template_id, provider, provider_catalog_id, provider_variant_id
    )
    values (
      ${id}, ${userId}, ${design.id}, ${variant.id}, ${variant.name}, 1, '',
      ${templateId}, ${printer}, ${catalogId}, ${variant.id}
    )
    on conflict (user_id, design_id, variant_id, colorway_id)
    do update set quantity = least(10, cart_items.quantity + 1), variant_label = excluded.variant_label
  `;
}

export async function updateCart(userId: string, cartId: string, quantity: number): Promise<void> {
  const sql = await getSql();
  const next = normalizeCartQuantity(quantity);
  if (next == null) {
    await sql`delete from cart_items where id = ${cartId} and user_id = ${userId}`;
    return;
  }
  await sql`update cart_items set quantity = ${next} where id = ${cartId} and user_id = ${userId}`;
}

/** Apply +1 or -1 in the database so two clicks cannot both write the same stale count. */
export async function nudgeCart(userId: string, cartId: string, delta: number): Promise<void> {
  const step = cartDelta(delta);
  const sql = await getSql();
  const bumped = await sql<{ id: string }>`
    update cart_items
    set quantity = least(10, quantity + ${step})
    where id = ${cartId} and user_id = ${userId} and quantity + ${step} >= 1
    returning id
  `;
  if (bumped.length === 0 && step < 0) {
    await sql`delete from cart_items where id = ${cartId} and user_id = ${userId} and quantity <= 1`;
  }
}

type CartJoin = DesignRow & {
  cart_id: string;
  cart_variant_id: string;
  cart_variant_label: string;
  quantity: number;
};

/**
 * Every column pricing and checkout read (the same list as my-store's myRows), and only the
 * data-URL marker in place of a picture, so a bag of kept Printful photos stays small.
 */
async function readCartRows(userId: string): Promise<CartJoin[]> {
  const sql = await getSql();
  return sql<CartJoin>`
    select d.id, d.user_id, d.collection_id, d.title, d.slug, d.status, d.product_id,
      d.product_name, d.product_type, d.variant_id, d.variant_label, d.color_name, d.color_hex,
      d.size_label, d.placement, d.technique, d.layers_json, d.print_file_id, d.retail_cents,
      d.currency, d.provider_product_id, d.template_id, d.provider, d.provider_catalog_id,
      d.provider_variant_id, d.garment_json, d.spots_json, d.set_id, d.blurb, d.tags_json,
      d.store_id, d.price_delta_cents, d.updated_at,
      case when left(d.mockup_url, 5) = ${DATA_MARKER} then ${DATA_MARKER} else d.mockup_url end
        as mockup_url,
      c.id as cart_id, c.variant_id as cart_variant_id, c.variant_label as cart_variant_label, c.quantity
    from cart_items c
    join designs d on d.id = c.design_id
    where c.user_id = ${userId}
    order by c.created_at asc
  `;
}

/**
 * The cart on its way to the printer, for pricing, shipping quotes and
 * checkout. A line the printer cannot make stops it here. The cart view reads
 * `readCartRows` so that line can still be seen and removed.
 */
function rowTemplate(row: { template_id?: string | null; product_id: string }): string {
  return row.template_id ?? row.product_id;
}

export async function cartRows(userId: string): Promise<CartJoin[]> {
  const rows = await readCartRows(userId);
  for (const row of rows) {
    // A maker can take a piece down after someone bagged it. The bag still shows it, so it can be removed.
    if (!canBuyDesign({ ownerId: row.user_id, status: row.status }, userId)) {
      throw new PublicError(`"${row.title}" is no longer for sale. Remove it from your bag to check out.`);
    }
    await assertOrderable(rowTemplate(row));
  }
  return rows;
}

export async function listCart(userId: string): Promise<CartLine[]> {
  const rows = await readCartRows(userId);
  const prices = new Map<string, number>();
  const provider = getPodProvider();
  const products = new Map<string, CatalogProduct>();
  for (const row of rows) {
    try {
      const catalogId = catalogLookupId(printerNow(), rowTemplate(row), row.provider_catalog_id);
      if (!catalogId) continue;
      let product = products.get(catalogId);
      if (!product) {
        product = await provider.getProduct(catalogId);
        products.set(catalogId, product);
      }
      const variant = findVariant(product, printerNow(), row.cart_variant_id);
      const price = variant ? pricePiece(row, product, variant) : null;
      if (price) prices.set(row.cart_id, price.unitCents);
    } catch {
      /* Catalog lookups can fail in the cart view. Checkout prices the order again. */
    }
  }
  return rows.map((row) => {
    const forSale = canBuyDesign({ ownerId: row.user_id, status: row.status }, userId);
    return {
      id: row.cart_id,
      designId: row.id,
      title: row.title,
      slug: row.slug,
      // A piece taken down since it was bagged shows no picture: the cart draws a blank square.
      mockupUrl: forSale ? pictureAddress(row.id, row.mockup_url, row.updated_at) : null,
      variantId: row.cart_variant_id,
      variantLabel: row.cart_variant_label,
      quantity: Number(row.quantity),
      unitCents: prices.get(row.cart_id) ?? Number(row.retail_cents),
      forSale,
    };
  });
}

/** The pixel size of stored print files, read from the start of each file. */
async function filePixels(ids: string[]): Promise<Map<string, { width: number; height: number }>> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (wanted.length === 0) return new Map();
  const sql = await getSql();
  const rows = await sql<{ id: string; mime: string; head: string }>`
    select id, mime, substr(data_base64, 1, 80000) as head from print_files
    where id = any(string_to_array(${wanted.join(",")}, ','))
  `;
  const sizes = new Map<string, { width: number; height: number }>();
  for (const row of rows) {
    const size = imageDimensions(row.mime, row.head);
    if (size) sizes.set(row.id, size);
  }
  return sizes;
}

/** True when a file's shape is not its print area's, as with a file saved before a print size changed. */
function offShape(pixels: { width: number; height: number } | undefined, area: { widthIn: number; heightIn: number } | undefined) {
  if (!pixels || !area || !(pixels.height > 0) || !(area.heightIn > 0)) return false;
  return Math.abs(pixels.width / pixels.height / (area.widthIn / area.heightIn) - 1) > 0.01;
}

export async function priceCart(userId: string) {
  const rows = await cartRows(userId);
  if (rows.length === 0) throw new PublicError("The cart is empty.");
  const provider = getPodProvider();
  const printer = printerNow();
  const products = new Map<string, CatalogProduct>();
  const lines = [];
  for (const row of rows) {
    if (!row.print_file_id) throw new PublicError(`${row.title} is missing a print file.`);
    // Live, a designer's stitched piece sells only once its maker agreed to every stitched
    // file's fee when publishing, so the shop is never billed a fee nobody pays back.
    // Refused before Printful is asked anything. A house store pays its own.
    if (readPodMode(process.env) === "live" && !isHouseMaker(row.user_id)) {
      const files = designSpots(row).filter(isStitched).map((spot) => spot.printFileId ?? "");
      if (files.length > 0) {
        const sql = await getSql();
        const agreed = await sql<{ print_file_id: string }>`
          select print_file_id from stitch_fees where design_id = ${row.id} and ended_at is null
        `;
        if (files.some((file) => !agreed.some((item) => item.print_file_id === file)))
          throw new PublicError(`Publish ${row.title} first. That is where you agree to the stitch file fee.`);
      }
    }
    const templateId = rowTemplate(row);
    const catalogId = catalogIdFor(printer, templateId, row.provider_catalog_id ?? row.product_id);
    if (!catalogId) throw new PublicError(`${row.title} is not bound to this printer yet.`);
    let product = products.get(catalogId);
    if (!product) {
      product = await provider.getProduct(catalogId);
      products.set(catalogId, product);
    }
    const variant = findVariant(product, printer, row.cart_variant_id);
    if (!variant || variant.retailCents == null)
      throw new PublicError(`${row.title} is not available in that size.`);
    if (!variant.inStock) throw new PublicError(`${row.title} is out of stock in that size.`);
    const area = fallbackPrintArea(variant.printAreas, row.placement);
    // A piece prints every spot that has art, each from its own file.
    const spots = designSpots(row);
    if (spots.some((spot) => !spot.printFileId))
      throw new PublicError(`${row.title} is missing a print file. Open it in the studio and save it again.`);
    // A stitched spot, the main one included, is made only where Printful stitches it today,
    // at today's stitched price.
    const stitched = spots.filter(isStitched);
    const unmade = stitched.find(
      (spot) => !product.placements.some((item) => item.placement === spot.placement && item.technique === STITCHED),
    );
    // Each spot the product lists is made the way it lists it today, printed or stitched; the
    // main spot carries the row's technique, which the order line sends.
    const offTechnique = spots.some((spot) => {
      const listed = product.placements.find((item) => item.placement === spot.placement);
      return listed != null && (spot.technique === STITCHED) !== (listed.technique === STITCHED);
    });
    if (unmade || offTechnique)
      throw new PublicError(`${row.title} has a stitched spot Printful can't make right now. Ask the maker to update the piece.`);
    const mixed = isMixed(spots.map((spot) => (isStitched(spot) ? STITCHED : spot.technique)));
    // A piece of one technique sends the row's on its order line, so it must match the spots
    // that print, even when the row's own main spot is hidden and so not among them.
    if (!mixed && (stitched.length > 0) !== (row.technique === STITCHED))
      throw new PublicError(`${row.title} has a stitched spot Printful can't make right now. Ask the maker to update the piece.`);
    // Printed and stitched at once only where the product carries the mix charge: practice
    // mode, and live once MIXED_LIVE flips. Never sold without the charge.
    if (mixed && product.mixedExtraWholesaleCents == null)
      throw new PublicError(`${row.title} is printed and stitched, and Printful doesn't make that here yet. Ask the maker to update the piece.`);
    // Two saved spots Printful prints only one of, by the product's lists today (as the save
    // and the design check read them), are never ordered. Live, until MIXED_LIVE flips, a
    // mixed piece is refused above with its own reason first.
    const [clash] = spotClashes(product, spots.map((spot) => spot.placement));
    if (clash) {
      const [earlier, later] = clash.map((key) => product.placements.find((item) => item.placement === key)?.title ?? key);
      throw new PublicError(`${row.title}: Printful prints the ${earlier} or the ${later}, not both. Ask the maker to update the piece.`);
    }
    // Printful stitches the piece, just not in this size (no embroidery price for it today).
    if (!stitchesIn(variant, stitched))
      throw new PublicError(`${row.title} can't be stitched in that size right now. Pick another size.`);
    // A spot saved earlier (a neck label saved in practice mode, say) may not be one this
    // size prints today. Refuse it here, before pricing, rather than at Printful. A printed
    // main spot needs its own area too: a size Printful can stitch but not print keeps only
    // its stitched areas.
    const printableAreas = variant.printAreas.filter(
      (item) => !item.placement.includes("label") && !item.placement.startsWith("embroidery_"),
    );
    for (const spot of spots) {
      if (spot.placement === row.placement && !spot.placement.startsWith("label_")) {
        // An older main spot may be unlisted and still falls back. A size with no printed
        // area left is one Printful can stitch but not print.
        if (isStitched(spot) || printableAreas.length > 0) continue;
      } else if (variant.printAreas.some((item) => item.placement === spot.placement)) continue;
      const name = product.placements.find((item) => item.placement === spot.placement)?.title ?? spot.placement;
      throw new PublicError(
        `${row.title} can't be printed on the ${name} in that size any more. Pick another size, or ask the maker to update the piece.`,
      );
    }
    // Each file's own size travels with it, so one saved at an older print size is fitted
    // into today's area instead of stretched. A one-spot piece whose file is off shape is
    // sent as a one-file list for the same reason.
    const pixels = await filePixels(spots.map((spot) => spot.printFileId ?? ""));
    // A piece printed and stitched sends each file's own technique; one technique sends none.
    const spotFiles = spots.map((spot) => {
      const own = pixels.get(spot.printFileId ?? "");
      const listed = product.placements.find((item) => item.placement === spot.placement);
      return {
        placement: spot.placement,
        url: fileUrl(spot.printFileId ?? ""),
        area: variant.printAreas.find((item) => item.placement === spot.placement) ?? undefined,
        ...(own ? { pixels: own } : {}),
        ...(mixed ? { technique: isStitched(spot) ? STITCHED : (listed?.technique ?? row.technique) } : {}),
      };
    });
    const files =
      spots.length > 1 || spotFiles.some((file) => offShape(file.pixels, file.area)) ? spotFiles : undefined;
    // The designer's price, every printed spot, and never below the floor.
    const price = pricePiece(row, product, variant);
    if (!price) throw new PublicError(`${row.title} is not available in that size.`);
    lines.push({
      designId: row.id,
      title: row.title,
      productType: product.type,
      variantId: variant.id,
      variantLabel: variant.name,
      quantity: Number(row.quantity),
      unitCents: price.unitCents,
      makingCents: price.makingCents,
      makerId: row.user_id,
      // Every file this line sends the printer, so a stitch file fee matches what was ordered.
      printFileIds: [...new Set(spots.map((spot) => spot.printFileId ?? "").filter(Boolean))],
      files,
      placement: row.placement,
      technique: row.technique,
      fileUrl: fileUrl(row.print_file_id),
      printArea: area,
      templateId,
      provider: printer,
      providerCatalogId: catalogId,
      providerVariantId: variant.id,
    });
  }
  return { provider, lines };
}

export async function quoteShipping(userId: string, recipientInput: unknown) {
  const recipient = parseRecipient(recipientInput);
  const { provider, lines } = await priceCart(userId);
  const rates = await provider.shippingRates({
    recipient,
    currency: "USD",
    items: lines.map((line) => ({
      variantId: line.variantId,
      quantity: line.quantity,
      retailCents: line.unitCents,
    })),
  });
  return { rates, subtotalCents: sumCents(lines), currency: "USD" as const };
}
