/** Identity of the pixels a mockup was rendered from. */
export function designVisualKey(input: {
  productId: string;
  variantId: string;
  placement: string;
  layers: unknown;
}): string {
  return JSON.stringify({
    productId: input.productId,
    variantId: input.variantId,
    placement: input.placement,
    layers: Array.isArray(input.layers) ? input.layers.map(withoutLock) : input.layers,
  });
}

/** A lock changes nothing in the picture. Old layers have none, so their keys stay the same. */
function withoutLock(layer: unknown): unknown {
  if (!layer || typeof layer !== "object" || !("locked" in layer)) return layer;
  const { locked: _locked, ...rest } = layer as Record<string, unknown>;
  return rest;
}
