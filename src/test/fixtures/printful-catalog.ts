/**
 * Printful v2 catalog payloads, in the shape `GET /v2/catalog-products`, `/prices`,
 * `/catalog-variants` and `/availability` return. The live job checks the keys the app reads still exist.
 */

type Placement = { placement: string; technique: string; layers?: { type: string }[]; conflicting_placements?: string[] };

export function catalogProduct(
  id: number,
  overrides: Partial<{
    name: string;
    type: string;
    is_discontinued: boolean;
    techniques: { key: string; display_name?: string; is_default?: boolean }[];
    placements: Placement[];
    colors: { name: string; value: string }[];
    sizes: string[];
  }> = {},
) {
  return {
    id,
    main_category_id: 24,
    type: overrides.type ?? "T-SHIRT",
    name: overrides.name ?? `Unisex Tee ${id}`,
    brand: "Bella + Canvas",
    model: "3001",
    image: `https://files.cdn.printful.com/products/${id}/product.jpg`,
    variant_count: 4,
    is_discontinued: overrides.is_discontinued ?? false,
    description: "Soft, light tee.",
    sizes: overrides.sizes ?? ["S", "M"],
    colors: overrides.colors ?? [
      { name: "Black", value: "#0c0c0c" },
      { name: "White", value: "#ffffff" },
    ],
    techniques: overrides.techniques ?? [{ key: "dtg", display_name: "DTG printing", is_default: true }],
    placements: overrides.placements ?? [
      { placement: "front", technique: "dtg", layers: [{ type: "file" }], conflicting_placements: ["front_large"] },
      { placement: "front_large", technique: "dtg", layers: [{ type: "file" }], conflicting_placements: ["front"] },
      { placement: "back", technique: "dtg", layers: [{ type: "file" }] },
      { placement: "sleeve_left", technique: "dtg", layers: [{ type: "file" }] },
      { placement: "label_inside", technique: "dtg", layers: [{ type: "file" }] },
      // Printful lists this on real products (Gildan 5000, id 438). It only draws mockups.
      { placement: "mockup", technique: "dtg", layers: [{ type: "file" }] },
      { placement: "embroidery_chest_left", technique: "embroidery", layers: [{ type: "file" }] },
    ],
  };
}

export function catalogPage(items: unknown[], total = items.length, offset = 0) {
  return { data: items, paging: { total, offset, limit: 100 } };
}

/** Prices for a product whose variants are `${id}01`… with the given dollars. */
export function catalogPrices(id: number, dollars: number[] = [12.5, 12.5, 12.5, 12.5]) {
  return {
    data: {
      currency: "USD",
      product: {
        id,
        placements: [
          { id: "front", title: "Front print", type: "printfile", technique_key: "dtg", price: "0.00", discounted_price: "0.00" },
          { id: "back", title: "Back print", type: "printfile", technique_key: "dtg", price: "5.95", discounted_price: "5.95" },
          { id: "sleeve_left", title: "Left sleeve", type: "printfile", technique_key: "dtg", price: "2.49", discounted_price: "2.49" },
          { id: "embroidery_chest_left", title: "Left chest", type: "printfile", technique_key: "embroidery", price: "3.95" },
        ],
      },
      variants: dollars.map((price, index) => ({
        id: Number(`${id}0${index + 1}`),
        techniques: [
          { technique_key: "dtg", technique_display_name: "DTG printing", price: price.toFixed(2), discounted_price: price.toFixed(2) },
          { technique_key: "embroidery", technique_display_name: "Embroidery", price: (price + 3).toFixed(2) },
        ],
      })),
    },
  };
}

export function catalogVariants(id: number) {
  const rows = [
    ["Black", "#0c0c0c", "S"],
    ["Black", "#0c0c0c", "M"],
    ["White", "#ffffff", "S"],
    ["White", "#ffffff", "M"],
  ] as const;
  return {
    data: rows.map(([color, hex, size], index) => ({
      id: Number(`${id}0${index + 1}`),
      catalog_product_id: id,
      name: `Unisex Tee (${color} / ${size})`,
      size,
      color,
      color_code: hex,
      image: `https://files.cdn.printful.com/products/${id}/${index + 1}.jpg`,
      placement_dimensions: [
        { placement: "front", height: 16, width: 12, orientation: "vertical" },
        { placement: "back", height: 16, width: 12, orientation: "vertical" },
        { placement: "sleeve_left", height: 3.5, width: 3.5, orientation: "vertical" },
        { placement: "embroidery_chest_left", height: 4, width: 4, orientation: "vertical" },
      ],
    })),
    paging: { total: rows.length, offset: 0, limit: 100 },
  };
}

/**
 * `GET /v2/catalog-products/{id}/availability` for the variants `${id}01`…, each "in stock"
 * unless listed in `notInStock` with Printful's word for it ("out of stock", "not fulfillable").
 */
export function catalogAvailability(id: number, notInStock: Record<number, string> = {}, count = 4) {
  return {
    data: Array.from({ length: count }, (_, index) => {
      const variant = Number(`${id}0${index + 1}`);
      return {
        catalog_variant_id: variant,
        techniques: [
          {
            technique: "dtg",
            selling_regions: [{ name: "usa", availability: notInStock[variant] ?? "in stock", placement_option_availability: [] }],
          },
          { technique: "embroidery", selling_regions: [{ name: "usa", availability: "in stock", placement_option_availability: [] }] },
        ],
      };
    }),
    paging: { total: count, offset: 0, limit: 100 },
  };
}

export const CATALOG_KEYS = {
  list: ["data", "paging"],
  product: ["id", "name", "type", "techniques", "placements", "is_discontinued"],
  prices: ["product", "variants"],
  variant: ["id", "size", "color", "color_code", "placement_dimensions"],
  availability: ["catalog_variant_id", "techniques"],
};
