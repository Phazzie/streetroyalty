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
    layers: visualLayers(input.layers),
  });
}

/** The layers as the picture sees them: the same list with each layer's lock taken off. */
export function visualLayers(layers: unknown): unknown {
  return Array.isArray(layers) ? layers.map(withoutLock) : layers;
}

/** A lock changes nothing in the picture. Old layers have none, so their keys stay the same. */
function withoutLock(layer: unknown): unknown {
  if (!layer || typeof layer !== "object" || !("locked" in layer)) return layer;
  const { locked: _locked, ...rest } = layer as Record<string, unknown>;
  return rest;
}
