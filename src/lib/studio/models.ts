import type { PieceBrand } from "../brand/brand.ts";
import type { DesignLayer } from "../pod/types.ts";

export type StudioConfig = {
  podMode: "live" | "sandbox";
  paymentsMode: "live" | "test" | "sandbox";
  markup: number;
  currency: "USD";
  /** Printful can make real photo mockups: the shop has its key and a public address. */
  photoMockups?: boolean;
};

export type DesignSummary = {
  id: string;
  title: string;
  slug: string;
  status: "draft" | "published";
  collectionId: string | null;
  collectionName?: string;
  productId: string;
  productName: string;
  productType: string;
  variantId: string;
  variantLabel: string;
  colorName: string;
  colorHex: string;
  sizeLabel: string;
  placement: string;
  technique: string;
  mockupUrl: string | null;
  retailCents: number;
  currency: string;
  updatedAt: string;
  /** Our garment id. Placement blanks use their sandbox id. */
  templateId: string;
  provider: "sandbox" | "printful";
  /** The listing: a short description and the tags shoppers search by. Empty on older pieces. */
  blurb: string;
  tags: string[];
};

export type ShopPiece = DesignSummary & {
  /** Every spot that carries art, front first. The price already counts each one. */
  placements: string[];
  /** makingCents is what the printer charges for that size, when it is known. */
  sizes: { variantId: string; label: string; retailCents: number; makingCents: number | null }[];
  /** True when Printful's sizes didn't load: `sizes` holds only the saved one. */
  sizesMissing?: true;
  /**
   * Whose store it sells in, the site's cut today (for "where the money goes"), and the
   * brand its tag and story card carry. No brand means the site's own name stands in.
   */
  store: { kind: "house" | "designer"; houseBps: number; brand?: PieceBrand | null };
};

/** One printed spot of a regular piece: its own art and its own print file. */
export type DesignSpot = {
  placement: string;
  technique: string;
  layers: DesignLayer[];
  printFileId: string | null;
};

export type DesignRecord = DesignSummary & {
  layers: DesignLayer[];
  /** Every spot with art, the first one being `placement` / `layers` / `printFileId`. */
  spots: DesignSpot[];
  printFileId: string | null;
};

export type CollectionRecord = {
  id: string;
  name: string;
  count: number;
};

export type CartLine = {
  id: string;
  designId: string;
  title: string;
  slug: string;
  mockupUrl: string | null;
  variantId: string;
  variantLabel: string;
  quantity: number;
  unitCents: number;
  /** False once the maker took the piece down. Its owner can still buy it. */
  forSale: boolean;
};

export type OrderSummary = {
  id: string;
  status: string;
  paymentStatus: string;
  currency: string;
  subtotalCents: number;
  shippingCents: number;
  /** Sales tax Stripe added on top of the total. 0 when none was collected. */
  taxCents: number;
  /** Before tax. What the buyer paid is totalCents + taxCents. */
  totalCents: number;
  /** Stripe's running refund total for the charge. 0 when nothing was refunded. */
  refundedCents: number;
  shippingMethod: string;
  /** Printful is holding it. Printful's words, its order number and its status word stay with the shop. */
  onHold: boolean;
  /** Stripe refunded everything the buyer paid. */
  refundedInFull: boolean;
  /** The buyer disputed the charge and it is open or lost. */
  disputed: boolean;
  trackingNumber: string | null;
  trackingUrl: string | null;
  sandbox: boolean;
  createdAt: string;
  items: { title: string; quantity: number; variantLabel: string; unitCents: number }[];
  /** Who and where it ships: "1 Crown St, Brooklyn, NY 11201, US". Never the phone or email. */
  shipTo: { name: string; line: string } | null;
};

/** A paid order as the people running the shop see it, with the buyer and the printer's note. */
export type ShopOrder = {
  id: string;
  status: string;
  totalCents: number;
  currency: string;
  sandbox: boolean;
  buyerName: string;
  buyerEmail: string;
  failureReason: string | null;
  providerStatus: string | null;
  /** Printful's own order number, so the shop can find it in the Printful dashboard. */
  printfulOrderId: string | null;
  /** Printful's words about the current hold. */
  holdReason: string | null;
  /** The approval sheet for the current hold, https on printful.com only. */
  holdLink: string | null;
  /** The buyer disputed the charge (open or lost), so the shop answers the dispute rather than refunding. */
  disputed: boolean;
  trackingUrl: string | null;
  createdAt: string;
  updatedAt: string;
  items: { title: string; quantity: number; variantLabel: string }[];
  /**
   * Why it is on the board: the printer refused it ("failed"), Printful took it and
   * then reported it failed ("printer"), the money did not match ("needs_review"),
   * Printful canceled it before it was refunded ("canceled"), Printful is holding it
   * ("held"), money went back while Printful still has it ("refunded": refunded in full,
   * or held after any refund or an open or lost dispute),
   * or a send to the printer died midway ("stalled").
   */
  stuck: "failed" | "printer" | "needs_review" | "canceled" | "held" | "refunded" | "stalled" | null;
};

export type ShopOrderBoard = {
  stuck: ShopOrder[];
  recent: ShopOrder[];
  /** A mail sender is set, so stuck orders are emailed too. When false the board is the only alert. */
  mailOn: boolean;
};
