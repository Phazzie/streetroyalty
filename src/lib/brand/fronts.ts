/**
 * The store fronts a designer can pick for their page. Ids only: what each one is called
 * and how it is drawn live with the fronts. Imports nothing, so the browser can load it.
 */
export const STORE_FRONTS = ["poster", "wheatpaste", "corner"] as const;
export type StoreFrontId = (typeof STORE_FRONTS)[number];

/** What every store wears until its designer picks. */
export const DEFAULT_FRONT: StoreFrontId = "poster";

export function isStoreFront(value: unknown): value is StoreFrontId {
  return typeof value === "string" && (STORE_FRONTS as readonly string[]).includes(value);
}
