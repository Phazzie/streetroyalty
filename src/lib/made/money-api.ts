import { createServerFn } from "@tanstack/react-start";
import type { CardFee } from "./math.ts";

/**
 * The card fee in use, for the "Where the money goes" bar. Open to anyone: the piece page
 * already prints the rate. Browser code gets it here, never from process.env.
 */
export const getCardFee = createServerFn({ method: "GET" }).handler(async (): Promise<CardFee> => {
  const { readMoneyFees } = await import("./money-settings.ts");
  const { cardFeeBps, cardFeeFixedCents } = readMoneyFees();
  return { cardFeeBps, cardFeeFixedCents };
});
