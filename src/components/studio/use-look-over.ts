import { useMemo, useRef, useState } from "react";
import { pieceSnapshot } from "@/components/studio/piece-snapshot";
import type { BlankState } from "@/components/studio/use-blank";
import type { PrintCheckState } from "@/components/studio/use-print-check";
import type { SaveState } from "@/components/studio/use-save";
import { isUnauthorized } from "@/lib/ai/access";
import { designVisualKey } from "@/lib/studio/design-key";
import { issuesVerdict, sortIssues, type DesignIssue } from "@/lib/studio/design-check";
import { lookOver as askLookOver } from "@/lib/studio/look-over-api";
import { textFit, type ImageFacts } from "@/lib/studio/preflight";
import type { LookFacts } from "@/lib/studio/look-over";
import type { SpotToCheck } from "@/lib/studio/design-check";

/** What a look-over said, and the design it said it about. */
type Seen = { key: string; verdict: string; issues: DesignIssue[] };

/** Every spot the house blanks print on: front, back and both sleeves. Matches the server's picture limit. */
const MAX_LOOK_SPOTS = 4;

const NOTES = {
  unavailable: "Claude can't look right now. The free checks above still stand.",
  limit: "That's today's AI asks used up. The free checks above still stand.",
  missed: "Claude couldn't read the piece that time. Try again in a moment.",
  failed: "The look-over didn't go through. Try again in a moment.",
} as const;

/** The facts Claude gets with the pictures: every layer's words or picture, its place and printed size. */
export function lookFacts(input: {
  piece: string;
  color: string;
  title: string;
  spots: SpotToCheck[];
  images: ImageFacts[];
  found: DesignIssue[];
}): LookFacts {
  return {
    piece: input.piece,
    color: input.color,
    title: input.title,
    spots: input.spots.map((spot) => ({
      placement: spot.placement,
      title: spot.title,
      widthIn: spot.area.widthIn,
      heightIn: spot.area.heightIn,
      layers: spot.layers.map((layer) => {
        if (layer.type === "text") {
          const fit = textFit(layer, spot.area);
          return {
            id: layer.id,
            kind: "words" as const,
            text: layer.text,
            font: layer.font,
            color: layer.color,
            x: layer.x,
            y: layer.y,
            widthIn: fit.widthIn,
            heightIn: fit.letterIn,
          };
        }
        const facts = input.images.find((item) => item.layerId === layer.id);
        const widthIn = 0.52 * layer.scale * spot.area.widthIn;
        return {
          id: layer.id,
          kind: "picture" as const,
          x: layer.x,
          y: layer.y,
          widthIn,
          heightIn: facts && facts.widthPx > 0 ? (widthIn * facts.heightPx) / facts.widthPx : widthIn,
          ...(facts ? { dpi: Math.round(facts.widthPx / Math.max(0.5, widthIn)) } : {}),
        };
      }),
    })),
    found: input.found.map((issue) => `${issue.title}: ${issue.say}`),
  };
}

/**
 * Claude's look over the finished piece, on a tap: it adds what the free checks can't
 * see and writes the store listing into the fields. What it found is dropped as soon as
 * the design changes, since it no longer describes the piece.
 */
export function useLookOver({ blank, check, keep }: { blank: BlankState; check: PrintCheckState; keep: SaveState }) {
  const { product, variant, aop, garment } = blank;
  const [seen, setSeen] = useState<Seen | null>(null);
  const [looking, setLooking] = useState(false);
  const [note, setNote] = useState("");
  const busy = useRef(false);

  const spots = check.spotsChecked;
  const key = useMemo(
    () =>
      designVisualKey({
        productId: product?.id ?? "",
        variantId: variant?.id ?? "",
        placement: spots.map((spot) => spot.placement).join(","),
        layers: spots.flatMap((spot) => spot.layers),
        garment: aop ? garment : null,
      }),
    [aop, garment, product?.id, spots, variant?.id],
  );
  const current = seen && seen.key === key ? seen : null;
  // The latest design and listing, read when Claude answers, so a slow answer never lands on a changed piece.
  const latest = useRef({ key, listing: "" });
  const listingNow = JSON.stringify([keep.title, keep.blurb, keep.tags]);
  latest.current = { key, listing: listingNow };

  async function run() {
    // An all-over piece's panels aren't in the picture Claude would see, so it isn't offered there yet.
    if (busy.current || !product || aop || spots.every((spot) => spot.layers.length === 0)) return;
    busy.current = true;
    setLooking(true);
    setNote("");
    const asked = { key, listing: listingNow };
    try {
      const printing = spots.filter((spot) => spot.layers.length > 0).slice(0, MAX_LOOK_SPOTS);
      const pictures = [];
      for (const spot of printing) {
        pictures.push(
          await pieceSnapshot({
            shape: product.type,
            colorHex: check.groundHex,
            placement: spot.placement,
            area: spot.area,
            layers: spot.layers,
          }),
        );
      }
      const facts = lookFacts({
        piece: product.name,
        color: variant?.color ?? "",
        title: keep.title,
        spots: printing,
        images: check.imageFacts,
        found: check.issues,
      });
      const result = await askLookOver({ data: { pictures, facts } });
      if (!result.ok) {
        setNote(NOTES[result.kind]);
        return;
      }
      const left = `${result.textLeft} AI ask${result.textLeft === 1 ? "" : "s"} left today.`;
      if (latest.current.key !== asked.key) {
        setNote(`The piece changed while Claude looked, so its read is set aside. Look again for a fresh one. ${left}`);
        return;
      }
      setSeen({ key: asked.key, verdict: result.verdict, issues: result.issues });
      if (result.listing && latest.current.listing === asked.listing) {
        keep.applyListing(result.listing);
        setNote(left);
      } else {
        setNote(result.listing ? `You edited the listing while Claude looked, so yours stays. ${left}` : left);
      }
    } catch (error) {
      setNote(isUnauthorized(error) ? "Sign in and Claude will look it over." : NOTES.failed);
    } finally {
      busy.current = false;
      setLooking(false);
    }
  }

  /** The free checks and Claude's finds together, worst first. */
  const issues = useMemo(() => sortIssues([...check.issues, ...(current?.issues ?? [])]), [check.issues, current]);

  /** How the piece stands with Claude's finds counted too, so "Clean" never sits above one of them. */
  const level = issuesVerdict(issues);

  return { issues, level, offered: !aop, verdict: current?.verdict ?? "", looked: Boolean(current), looking, note, run };
}

export type LookOverState = ReturnType<typeof useLookOver>;
