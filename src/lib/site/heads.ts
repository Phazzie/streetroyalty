import { createServerFn } from "@tanstack/react-start";
import { pageTitle, PLATFORM } from "../brand/platform.ts";
import { formatMoney } from "../pod/money.ts";
import type { MakerHead, PieceHead } from "./heads.server.ts";

export type { MakerHead, MakerMoved, PieceHead } from "./heads.server.ts";

type Meta = { title: string } | { name: string; content: string };

/** Open: what a published piece's page says in the tab and in search, or null. */
export const pieceHead = createServerFn({ method: "GET" })
  .validator((input: { slug?: string }) => ({
    slug: String(input?.slug ?? "")
      .trim()
      .slice(0, 200),
  }))
  .handler(async ({ data }) => {
    const { pieceHeadFor } = await import("./heads.server.ts");
    return pieceHeadFor(data.slug);
  });

/** Open: a maker's name and bio for their page's head, `{ moved }` for a held old handle, or null. */
export const makerHead = createServerFn({ method: "GET" })
  .validator((input: { handle?: string }) => ({
    handle: String(input?.handle ?? "")
      .trim()
      .slice(0, 64),
  }))
  .handler(async ({ data }) => {
    const { makerHeadFor } = await import("./heads.server.ts");
    return makerHeadFor(data.handle);
  });

/** At most `limit` characters, counted as code points so an emoji is never cut in half. */
function cut(text: string, limit: number, more = ""): string {
  const chars = Array.from(text);
  return chars.length > limit ? `${chars.slice(0, limit).join("")}${more}` : text;
}

/** "Night Bus by Ada · Chey Society" and "Heavy Tee in Black, $38. Printed when you order it." */
export function pieceMeta(head: PieceHead): Meta[] {
  return [
    { title: pageTitle(`${cut(head.title, 80, "…")} by ${head.makerName}`) },
    {
      name: "description",
      content: `${head.productName} in ${head.colorName}, ${formatMoney(head.retailCents)}. Printed when you order it.`,
    },
  ];
}

/** The bio's first 150 characters, or a plain line when there is no bio. */
export function makerMeta(head: MakerHead): Meta[] {
  const bio = head.bio.replace(/\s+/g, " ").trim();
  return [
    { title: pageTitle(`${head.name} (@${head.handle})`) },
    {
      name: "description",
      content: bio ? cut(bio, 150) : `Pieces by ${head.name} on ${PLATFORM.name}.`,
    },
  ];
}
