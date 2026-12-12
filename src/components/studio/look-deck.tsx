import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LookPreview } from "@/components/studio/look-preview";
import type { IdeaCard, LogoCard } from "@/lib/studio/ideas";

/** One card in the deck, whatever made it. */
export type DeckCard =
  { kind: "idea"; card: IdeaCard } | { kind: "logo"; card: LogoCard; src: string };

const cardId = (item: DeckCard) => item.card.id;

/**
 * The swipe deck: one look per card, the next one peeking in from the right so a thumb
 * knows to swipe. Each card says what it is and has one button to use it.
 */
export function LookDeck({
  cards,
  loading,
  onUse,
  onMore,
  moreLabel,
}: {
  cards: DeckCard[];
  loading: boolean;
  onUse: (card: DeckCard) => void;
  onMore?: () => void;
  moreLabel?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);

  function onScroll() {
    const node = track.current;
    if (!node || node.children.length === 0) return;
    const first = node.children[0] as HTMLElement;
    const step = first.offsetWidth + 16;
    setAt(Math.max(0, Math.min(cards.length - 1, Math.round(node.scrollLeft / step))));
  }

  function jump(index: number) {
    const node = track.current;
    const child = node?.children[index] as HTMLElement | undefined;
    if (!node || !child) return;
    node.scrollTo({ left: child.offsetLeft - node.offsetLeft, behavior: "smooth" });
  }

  if (loading) {
    return (
      <div aria-busy="true" className="-mx-4 flex gap-4 overflow-hidden px-4">
        {[0, 1].map((index) => (
          <div key={index} className="w-[82%] shrink-0 border-2 border-line bg-surface p-3 sm:w-72">
            <div className="clean-sweep aspect-[4/5] w-full bg-cream" />
            <div className="pending-pulse mt-3 h-5 w-2/3 bg-line" />
            <div className="pending-pulse mt-2 h-4 w-full bg-line" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div>
      <div
        ref={track}
        onScroll={onScroll}
        className="-mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth px-4 pb-3 [scrollbar-width:none]"
        aria-label="Looks"
      >
        {cards.map((item, index) => (
          <article
            key={cardId(item)}
            aria-roledescription="look"
            aria-label={`${index + 1} of ${cards.length}`}
            className="flex w-[82%] shrink-0 snap-center flex-col border-2 border-ink bg-surface sm:w-72"
          >
            <LookCardBody item={item} />
            <div className="mt-auto p-3 pt-0">
              <Button className="w-full" onClick={() => onUse(item)}>
                {item.kind === "logo" ? "Put it on this" : "Use this look"}
              </Button>
            </div>
          </article>
        ))}
      </div>

      <div className="mt-1 flex items-center justify-between gap-3">
        <div className="flex gap-1.5" role="tablist" aria-label="Pick a look">
          {cards.map((item, index) => (
            <button
              key={cardId(item)}
              type="button"
              role="tab"
              aria-selected={index === at}
              aria-label={`Look ${index + 1}`}
              onClick={() => jump(index)}
              className={`h-2.5 transition-[width,background-color] duration-200 ${index === at ? "w-6 bg-accent" : "w-2.5 bg-line"}`}
            />
          ))}
        </div>
        {onMore ? (
          <Button variant="ghost" className="h-11 px-3 text-sm sm:h-10" onClick={onMore}>
            {moreLabel ?? "Show me more"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function LookCardBody({ item }: { item: DeckCard }) {
  const { card } = item;
  const piece = `${card.piece.name} in ${card.color.name.toLowerCase()}`;
  if (item.kind === "logo") {
    return (
      <>
        <div className="border-b-2 border-ink" style={{ background: shade(card.color.hex) }}>
          <LookPreview
            shape={card.piece.shape}
            colorHex={card.color.hex}
            placement={card.placement}
            {...(card.area ? { printArea: card.area } : {})}
            logo={item.src}
            label={`Your logo on the ${piece}`}
          />
        </div>
        <div className="p-3">
          <h3 className="font-display text-xl leading-none tracking-tight uppercase">
            {card.piece.name}
          </h3>
          <p className="mt-2 flex items-center gap-2 text-sm text-muted">
            <Swatch hex={card.color.hex} /> {card.color.name}
          </p>
        </div>
      </>
    );
  }
  const idea = item.card;
  return (
    <>
      <div className="border-b-2 border-ink" style={{ background: shade(idea.color.hex) }}>
        <LookPreview
          shape={idea.piece.shape}
          colorHex={idea.color.hex}
          placement={idea.placement}
          {...(idea.area ? { printArea: idea.area } : {})}
          ops={idea.ops}
          art={idea.art}
          label={`${idea.title} on the ${piece}`}
        />
      </div>
      <div className="p-3">
        <h3 className="font-display text-xl leading-none tracking-tight uppercase">{idea.title}</h3>
        <p className="mt-2 text-sm text-fg">{idea.pitch}</p>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          <Swatch hex={idea.color.hex} />
          <span>{piece}</span>
          {idea.art ? <span className="text-accent">· draws 1 AI picture</span> : null}
        </p>
      </div>
    </>
  );
}

function Swatch({ hex }: { hex: string }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3.5 shrink-0 border border-ink"
      style={{ background: hex }}
    />
  );
}

/** A backdrop for the garment drawing: a deep or pale wash that sets the colour off. */
function shade(hex: string): string {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  const light =
    ((value >> 16) & 255) * 0.3 + ((value >> 8) & 255) * 0.59 + (value & 255) * 0.11 > 150;
  return light
    ? "radial-gradient(circle at 50% 35%, #3a1219, #120609 70%)"
    : "radial-gradient(circle at 50% 30%, #c43a4e, #4a0d1a 45%, #140508 85%)";
}
