/**
 * The studio's blank picker: which pieces a search and a group chip leave, in shelf
 * order. Pure and safe on the client.
 */
import type { PieceCard, PieceShelf } from "../pod/piece-cards.ts";
import type { CatalogCard } from "./blanks.ts";

/** "all", or one shelf's key. */
export type PieceFilter = { query: string; group: string };

export type PickerRow = { kind: "shelf"; shelf: PieceShelf } | { kind: "piece"; piece: PieceCard; shelf: PieceShelf };

/**
 * Every word has to show up in the piece's name, maker or shelf, so "hoodie" finds
 * a "Hooded Sweatshirt" on the Hoodies shelf. Shelves left empty drop out.
 */
export function filterShelves(shelves: readonly PieceShelf[], { query, group }: PieceFilter): PieceShelf[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0 && group === "all") return [...shelves];
  return shelves
    .filter((shelf) => group === "all" || shelf.key === group)
    .map((shelf) => {
      const title = shelf.title.toLowerCase();
      const pieces = shelf.pieces.filter((piece) => {
        const text = `${piece.name} ${piece.maker} ${title}`.toLowerCase();
        return words.every((word) => text.includes(word));
      });
      return pieces.length === shelf.pieces.length ? shelf : { ...shelf, pieces };
    })
    .filter((shelf) => shelf.pieces.length > 0);
}

/** The first `limit` pieces as one list, each shelf's heading ahead of its first piece. */
export function pickerRows(shelves: readonly PieceShelf[], limit: number): PickerRow[] {
  const rows: PickerRow[] = [];
  let left = limit;
  for (const shelf of shelves) {
    if (left <= 0) break;
    const pieces = shelf.pieces.slice(0, left);
    if (pieces.length === 0) continue;
    rows.push({ kind: "shelf", shelf });
    for (const piece of pieces) rows.push({ kind: "piece", piece, shelf });
    left -= pieces.length;
  }
  return rows;
}

export function shelfCount(shelves: readonly PieceShelf[]): number {
  return shelves.reduce((sum, shelf) => sum + shelf.pieces.length, 0);
}

/** House cards carry no photo; the studio's own house shelf has one for each. */
export function withHousePhotos(shelves: PieceShelf[], house: readonly CatalogCard[]): PieceShelf[] {
  const photos = new Map(house.flatMap((item) => (item.imageUrl ? [[item.id, item.imageUrl] as const] : [])));
  if (photos.size === 0) return shelves;
  return shelves.map((shelf) => ({
    ...shelf,
    pieces: shelf.pieces.map((piece) => {
      const imageUrl = piece.imageUrl ?? photos.get(piece.id);
      return imageUrl && imageUrl !== piece.imageUrl ? { ...piece, imageUrl } : piece;
    }),
  }));
}
