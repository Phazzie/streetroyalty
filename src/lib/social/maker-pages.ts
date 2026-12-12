import { makerPage } from "./api.ts";
import { appendNew } from "./paging.ts";

type Answer = Awaited<ReturnType<typeof makerPage>>;

/**
 * A maker's page with up to `cap` of their pieces, read a page at a time. For the callers
 * that show a whole shop with no "Load more" (Chey's page, your store's editor), so they
 * keep every piece they had before pages came in. A moved handle answers as makerPage does.
 */
export async function makerShopUpTo(handle: string, cap: number): Promise<Answer> {
  const first = await makerPage({ data: { handle } });
  if ("moved" in first) return first;
  let shop = first;
  while (shop.more && shop.next && shop.pieces.length < cap) {
    const page = await makerPage({ data: { handle, after: shop.next } });
    if ("moved" in page) {
      // The handle moved between pages: keep what was read, and say so.
      console.warn("maker pages: handle moved mid-read", { handle, moved: page.moved });
      break;
    }
    shop = {
      ...shop,
      pieces: appendNew(shop.pieces, page.pieces),
      more: page.more,
      next: page.next,
    };
  }
  if (shop.pieces.length <= cap) return shop;
  return { ...shop, pieces: shop.pieces.slice(0, cap), more: true };
}
