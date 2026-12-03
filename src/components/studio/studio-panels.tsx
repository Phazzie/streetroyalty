import { IssueList, ListingFields, LookOverButton, PublishAnyway } from "@/components/studio/design-check";
import { verdictLine } from "@/lib/studio/design-check";
import { Panel } from "@/components/studio/shell";
import type { Studio } from "@/components/studio/use-studio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/pod/money";
import { AOP_ORDER_CLOSED, canOrderProduct } from "@/lib/studio/garments";
import { studioErrorText } from "@/lib/studio/notes";

/** The blanks the shop prints on. */
export function BlanksPanel({ studio }: { studio: Studio }) {
  const { catalog, product, chooseProduct } = studio.blank;
  const { setNote } = studio.status;
  const { arm } = studio.design;
  return (
    <Panel title="Blanks">
      <div className="flex w-full min-w-0 gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
        {catalog.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={product?.id === item.id}
            onClick={() => {
              arm();
              void chooseProduct(item.id).catch((error) => setNote(studioErrorText(error)));
            }}
            className={`studio-card flex w-32 shrink-0 flex-col border-2 p-1.5 text-left lg:w-full lg:flex-row lg:items-center lg:gap-2 ${product?.id === item.id ? "border-accent" : "border-line"}`}
          >
            {item.imageUrl ? (
              <img
                src={item.imageUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="mb-1 aspect-square w-full object-cover lg:mb-0 lg:size-16 lg:shrink-0"
              />
            ) : null}
            <span className="min-w-0">
              <span className="block font-display text-[0.65rem] uppercase">{item.type}</span>
              <span className="block text-sm leading-tight">{item.name}</span>
              {item.construction === "aop" ? <span className="block text-xs text-muted">All-over print</span> : null}
            </span>
          </button>
        ))}
      </div>
    </Panel>
  );
}

/** The piece's name, spots, colour, size and price. */
export function PiecePanel({ studio }: { studio: Studio }) {
  const { placement, setPlacement, arm } = studio.design;
  const { product, variant, variantId, setVariantId, colors, sizes, aop } = studio.blank;
  const { title, setTitle } = studio.keep;
  const { spots, spotExtra, spotWholesale } = studio;
  return (
    <Panel title="Piece">
      <label className="mb-2 block text-sm text-muted" htmlFor="piece-title">
        Name
      </label>
      <Input id="piece-title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <div className="mt-3">
        <ListingFields studio={studio} />
      </div>
      {aop ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {product?.placements.map((item) => (
            <button
              key={item.placement}
              type="button"
              aria-pressed={placement === item.placement}
              onClick={() => setPlacement(item.placement)}
              className={`chip ${placement === item.placement ? "chip-on" : ""}`}
            >
              {item.title}
            </button>
          ))}
        </div>
      ) : product ? (
        <p className="mt-2 text-sm text-muted">
          Each spot has its own art. Every spot with art gets printed.
          {spots.length > 1 ? ` ${spots.length} spots print on this piece.` : ""}
        </p>
      ) : null}
      <p className="mt-4 text-sm text-muted">Colour{variant ? `: ${variant.color}` : ""}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {colors.map((item) => (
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
      </div>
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
            className={`chip ${item.id === variantId ? "chip-on" : ""}`}
          >
            {item.size}
          </button>
        ))}
      </div>
      <p className="mt-4 font-display text-2xl">
        {variant?.retailCents != null ? formatMoney(variant.retailCents + spotExtra) : "—"}
      </p>
      {spotExtra > 0 ? (
        <p className="text-sm text-muted">Includes {formatMoney(spotExtra)} for the extra print spots.</p>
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
  const { product, aop } = studio.blank;
  const closed = aop && product && !canOrderProduct(product.id);
  return (
    <Panel title="Print check">
      <p className="mb-2 text-sm text-muted">
        {closed
          ? `These checks cover the chest logo only. ${AOP_ORDER_CLOSED}`
          : `${aop ? "These checks cover your logo layers. The panels print from the print sheets. " : ""}${verdictLine(verdict, issues.length)}`}
      </p>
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
  const { aop } = studio.blank;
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
          {photoReady && !aop ? "Real photo" : "Mockup"}
        </Button>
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
    </Panel>
  );
}
