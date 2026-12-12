import { BlankPicker } from "@/components/studio/blank-picker";
import { IssueList, ListingFields, LookOverButton, PublishAnyway } from "@/components/studio/design-check";
import { AllColoursChip } from "@/components/studio/my-colours";
import { useMyColours } from "@/components/studio/use-my-colours";
import { verdictLine } from "@/lib/studio/design-check";
import { Panel } from "@/components/studio/shell";
import { StitchFee } from "@/components/studio/stitch-fee";
import type { Studio } from "@/components/studio/use-studio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isStitched, mixedExtraCents } from "@/lib/pod/embroidery";
import { formatMoney } from "@/lib/pod/money";
import { garmentRow } from "@/lib/studio/my-colours";
import { studioErrorText } from "@/lib/studio/notes";
import { shelfCount } from "@/lib/studio/piece-filter";

/** The blanks the shop prints on: every piece All pieces shows. */
export function BlanksPanel({ studio }: { studio: Studio }) {
  const { catalog, shelves, product, chooseProduct } = studio.blank;
  const { setNote } = studio.status;
  const { arm } = studio.design;
  const count = shelfCount(shelves);
  return (
    <Panel
      title="Blanks"
      action={
        count > 0 ? (
          <p className="text-xs text-subtle">
            <span className="font-display text-sm text-fg">{count}</span> to pick from
          </p>
        ) : null
      }
    >
      <BlankPicker
        shelves={shelves}
        house={catalog}
        currentId={product?.id}
        onPick={(id) => {
          arm();
          void chooseProduct(id).catch((error) => setNote(studioErrorText(error)));
        }}
      />
    </Panel>
  );
}

/** The piece's name, spots, colour, size and price. */
export function PiecePanel({ studio }: { studio: Studio }) {
  const { arm } = studio.design;
  const { product, variant, variantId, setVariantId, colors, sizes } = studio.blank;
  const { title, setTitle } = studio.keep;
  const { spots, spotExtra, spotWholesale } = studio;
  // A piece printed and stitched names its mix charge apart from the spots'.
  const mix = mixedExtraCents(product, spots.map((spot) => spot.placement), "retail");
  // A brand that picked garment colours sees those first; the switch shows the rest.
  const { garments, showAll } = useMyColours();
  const row = garmentRow(colors, garments, showAll, variant?.color);
  return (
    <Panel title="Piece">
      <label className="mb-2 block text-sm text-muted" htmlFor="piece-title">
        Name
      </label>
      <Input id="piece-title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <div className="mt-3">
        <ListingFields studio={studio} />
      </div>
      {product ? (
        <p className="mt-2 text-sm text-muted">
          Each spot has its own art. Every spot with art gets printed.
          {spots.length > 1 ? ` ${spots.length} spots print on this piece.` : ""}
        </p>
      ) : null}
      <p className="mt-4 text-sm text-muted">Colour{variant ? `: ${variant.color}` : ""}</p>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Colour">
        {row.colors.map((item) => (
          <button
            key={item.color}
            type="button"
            aria-label={item.color}
            title={item.color}
            aria-pressed={variant?.color === item.color}
            onClick={() => {
              const match =
                product?.variants.find((entry) => entry.color === item.color && entry.size === variant?.size) ?? item;
              arm();
              setVariantId(match.id);
            }}
            className={`size-11 border-2 ${variant?.color === item.color ? "border-accent ring-2 ring-accent/50" : "border-ink"}`}
            style={{ background: item.colorHex }}
          />
        ))}
        {row.chip ? <AllColoursChip /> : null}
      </div>
      {row.none ? <p className="mt-2 text-sm text-muted">None of your colours come on this blank.</p> : null}
      <p className="mt-4 text-sm text-muted">Size</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {sizes.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={item.id === variantId}
            onClick={() => {
              arm();
              setVariantId(item.id);
            }}
            className={`chip max-sm:min-w-11 ${item.id === variantId ? "chip-on" : ""}`}
          >
            {item.size}
          </button>
        ))}
      </div>
      <p className="mt-4 font-display text-2xl">
        {variant?.retailCents != null ? formatMoney(variant.retailCents + spotExtra) : "—"}
      </p>
      {spotExtra > 0 ? (
        <p className="text-sm text-muted">
          Includes {formatMoney(spotExtra - mix)} for the {spots.some(isStitched) ? "stitched and extra" : "extra print"} spots
          {mix > 0 ? `, and ${formatMoney(mix)} for printing and stitching one piece` : ""}.
        </p>
      ) : null}
      <p className="text-sm text-muted">
        {variant?.wholesaleCents != null
          ? `Print cost ${formatMoney(variant.wholesaleCents + spotWholesale)}`
          : "Price lands with the catalog."}
      </p>
    </Panel>
  );
}

/** What will print badly, each with its fix, Claude's look, and the say-so to publish anyway. */
export function PrintCheckPanel({ studio }: { studio: Studio }) {
  const { issues, level: verdict } = studio.lookOver;
  return (
    <Panel title="Print check">
      <p className="mb-2 text-sm text-muted">{verdictLine(verdict, issues.length)}</p>
      <IssueList issues={issues} studio={studio} />
      <PublishAnyway studio={studio} />
      <LookOverButton studio={studio} className="mt-3" />
    </Panel>
  );
}

/** Collection, photos, save, publish and cart. */
export function KeepPanel({ studio }: { studio: Studio }) {
  const { collectionId, setCollectionId, collections, newCollection, onSave, onPublish, onCart } = studio.keep;
  const { photoReady, photoBusy, onPhotos } = studio.photos;
  const { busy } = studio.status;
  return (
    <Panel title="Keep it">
      <label className="mb-2 block text-sm text-muted" htmlFor="collection">
        Collection
      </label>
      <select
        id="collection"
        value={collectionId}
        onChange={(event) => setCollectionId(event.target.value)}
        className="mb-3 h-12 w-full border-2 border-ink bg-cream px-3 text-fg"
      >
        <option value="">No collection</option>
        {collections.map((collection) => (
          <option key={collection.id} value={collection.id}>
            {collection.name}
          </option>
        ))}
      </select>
      <Button
        variant="ghost"
        className="mb-3 w-full"
        onClick={() => {
          const name = window.prompt("Collection name");
          if (!name) return;
          newCollection(name);
        }}
      >
        New collection
      </Button>
      <div className="grid gap-2">
        <Button disabled={busy || photoBusy} onClick={() => void onPhotos()}>
          {photoReady ? "Real photo" : "Mockup"}
        </Button>
        {/* On every size: the save bar's Publish brings it into view on a phone. */}
        <StitchFee studio={studio} />
        {/* On a phone these three live in the save bar at the bottom of the screen. */}
        <div className="hidden gap-2 lg:grid">
          <Button variant="ghost" disabled={busy} onClick={() => void onSave()}>
            Save
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void onPublish()}>
            Publish
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void onCart()}>
            Add to cart
          </Button>
        </div>
      </div>
    </Panel>
  );
}
