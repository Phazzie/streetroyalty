/** What the bag says when a size cannot be priced. A missing size and a missing price are different. */
export function missingCartPrice(
  title: string,
  variant: { retailCents: number | null } | null | undefined,
): string {
  if (!variant) return `${title} is not available in that size.`;
  return `${title} can't get a price right now. Try again.`;
}
