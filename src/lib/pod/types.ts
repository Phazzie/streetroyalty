/** Shared print-on-demand types. Safe to import from client code. */

import type { DesignLayer } from "../studio/layers.ts";

export type PodMode = "live" | "sandbox";

/** Printful asks for print files at 150 DPI or more on anything that is not a paper print. */
export const PRINT_DPI = 150;

/**
 * sandbox: no card at all, a button stands in for paying.
 * test: real Stripe Checkout with a test key and test cards, printing must stay sandboxed.
 * live: real cards, real printing.
 */
export type PaymentsMode = "live" | "test" | "sandbox";

export type PlacementId = "front" | "back" | "sleeve_left" | "sleeve_right" | string;

export type CatalogColor = {
  name: string;
  hex: string;
  /** Stable color id. Display names can change without changing this. */
  code?: string;
};

export type PrintArea = {
  placement: string;
  widthIn: number;
  heightIn: number;
  dpi: number;
};

export type CatalogVariant = {
  id: string;
  productId: string;
  name: string;
  size: string;
  /** Stable size id. `size` is the label a buyer sees. */
  sizeCode?: string;
  color: string;
  /** Stable color id. `color` is the label a buyer sees. */
  colorCode?: string;
  colorHex: string;
  wholesaleCents: number | null;
  retailCents: number | null;
  currency: string;
  printAreas: PrintArea[];
  imageUrl?: string;
  inStock: boolean;
};

export type CatalogPlacement = {
  placement: string;
  technique: string;
  title: string;
  /** What printing this spot adds to the retail price, in cents. Absent means nothing. */
  extraRetailCents?: number;
  /** What the printer charges for this spot, in cents. */
  extraWholesaleCents?: number;
  /** Spots of this product the printer prints only one of, with this one. Absent means none. */
  conflicts?: string[];
};

export type CatalogProduct = {
  id: string;
  name: string;
  type: string;
  brand?: string;
  description: string;
  imageUrl?: string;
  discontinued: boolean;
  techniques: { key: string; title: string; isDefault: boolean }[];
  placements: CatalogPlacement[];
  colors: CatalogColor[];
  sizes: string[];
  variants: CatalogVariant[];
  /** What a piece that is both printed and stitched adds, at retail. Absent where mixing isn't offered. */
  mixedExtraRetailCents?: number;
  /** What a piece that is both printed and stitched adds, at the printer's price. */
  mixedExtraWholesaleCents?: number;
};

export type CatalogPage = {
  products: CatalogProduct[];
  total: number;
  offset: number;
  limit: number;
};

export type { DesignLayer };

export type MockupRequest = {
  productId: string;
  variantId: string;
  placement: string;
  technique: string;
  fileUrl?: string;
  colorHex: string;
  productType: string;
  layers: DesignLayer[];
  printArea?: PrintArea;
};

export type MockupResult = {
  id: string;
  status: "pending" | "completed" | "failed";
  mockupUrl?: string;
  error?: string;
};

export type FileUpload = {
  url: string;
  filename: string;
};

export type UploadedFile = {
  id: string;
  url: string;
  status: string;
};

export type Recipient = {
  name: string;
  address1: string;
  address2?: string;
  city: string;
  stateCode?: string;
  countryCode: string;
  zip: string;
  phone?: string;
  email?: string;
};

export type ShippingItem = {
  variantId: string;
  quantity: number;
  retailCents: number;
};

export type ShippingRate = {
  id: string;
  name: string;
  rateCents: number;
  currency: string;
  minDays: number | null;
  maxDays: number | null;
};

export type DraftOrderItem = {
  externalId: string;
  variantId: string;
  quantity: number;
  retailCents: number;
  name: string;
  placement: string;
  technique: string;
  fileUrl: string;
  printArea?: PrintArea;
  /**
   * One file per placement. When present the printer gets these instead of the
   * single `placement` / `fileUrl` pair. A file with an `area` is placed in
   * that print area; one without fills its placement. `pixels` is the file's own size: a
   * file whose shape differs from its area (saved before a print size changed) is fitted
   * inside the area and centred, never stretched. `technique` is the file's own, set only on a
   * piece both printed and stitched; absent means the item's.
   */
  files?: { placement: string; url: string; area?: PrintArea; pixels?: { width: number; height: number }; technique?: string }[];
};

export type DraftOrderRequest = {
  externalId: string;
  recipient: Recipient;
  shippingMethod: string;
  items: DraftOrderItem[];
  currency: string;
};

export type ProviderOrder = {
  id: string;
  externalId?: string;
  status: string;
  confirmed: boolean;
};

export type SyncVariant = {
  catalogVariantId: string;
  retailPrice: string;
  files: { placement: string; url: string }[];
};

export type SyncProductInput = {
  externalId: string;
  name: string;
  thumbnailUrl?: string;
  existingId?: string;
  variants: SyncVariant[];
};

export type SyncedProduct = {
  id: string;
};

export type WebhookRegistration = {
  url: string;
  events: string[];
  /** Hex secret returned by Printful. Present only when the provider created one. */
  secretHex?: string;
};

export interface PodProvider {
  readonly id: "printful" | "sandbox";
  listProducts(input?: { offset?: number; limit?: number }): Promise<CatalogPage>;
  getProduct(productId: string): Promise<CatalogProduct>;
  uploadFile(file: FileUpload): Promise<UploadedFile>;
  createMockup(input: MockupRequest): Promise<MockupResult>;
  getMockup(taskId: string): Promise<MockupResult>;
  shippingRates(input: {
    recipient: Recipient;
    items: ShippingItem[];
    currency: string;
  }): Promise<ShippingRate[]>;
  createDraftOrder(input: DraftOrderRequest): Promise<ProviderOrder>;
  confirmOrder(orderId: string): Promise<ProviderOrder>;
  cancelOrder(orderId: string): Promise<void>;
  getOrder(orderId: string): Promise<ProviderOrder>;
  syncProduct(input: SyncProductInput): Promise<SyncedProduct>;
  registerWebhooks(url: string): Promise<WebhookRegistration>;
}

export class PodError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "PodError";
    this.status = status;
  }
}
