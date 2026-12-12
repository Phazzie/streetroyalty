import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ShopWindow } from "@/components/makers/shop-window";
import { RackCard } from "@/components/rack/rack-card";
import { Note } from "@/components/studio/shell";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/pod/money";
import { dollarsToCents } from "@/lib/made/math";
import type { makerPage } from "@/lib/social/api";
import { describeMyStore, saveMyLook, setMyPiecePrice } from "@/lib/stores/api";
import {
  AWNINGS,
  BANNER_MAX,
  DESCRIBE_MAX,
  FONTS,
  GROUNDS,
  LEAD_MAX,
  LOGO_MAX_BYTES,
  accentReads,
  cleanLook,
  readableAccent,
  type Awning,
  type Font,
  type Ground,
  type StoreLook,
} from "@/lib/stores/look";
import type { MyStore, StorePiece } from "@/lib/stores/my-store.server";
import { keepFor } from "@/lib/stores/pricing";

type Shop = Exclude<Awaited<ReturnType<typeof makerPage>>, { moved: string }>;

const QUICK_ACCENTS = ["#e0182d", "#ff3b4e", "#b0101f", "#f2ead9", "#9aa3ad", "#a3b06a", "#c9a227"];

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <fieldset className="grid gap-2 border-t-2 border-line pt-4">
      <legend className="font-display text-sm tracking-wide uppercase">{label}</legend>
      {children}
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
    </fieldset>
  );
}

function Choice({
  name,
  checked,
  onPick,
  children,
}: {
  name: string;
  checked: boolean;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <label
      className={`chip inline-flex min-h-11 cursor-pointer items-center gap-2 ${checked ? "chip-on" : ""}`}
    >
      <input type="radio" name={name} checked={checked} onChange={onPick} className="sr-only" />
      {children}
    </label>
  );
}

/** A picture shrunk to a logo: at most 256 pixels a side, small enough to keep in the look. */
async function logoFromFile(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type))
    throw new Error("Use a PNG, JPEG or WebP picture.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const [type, quality] of [
      ["image/png", undefined],
      ["image/webp", 0.9],
      ["image/webp", 0.7],
    ] as const) {
      const data = canvas.toDataURL(type, quality);
      const bytes = Math.floor(((data.split(",")[1] ?? "").length * 3) / 4);
      if (data.startsWith(`data:${type}`) && bytes <= LOGO_MAX_BYTES) return data;
    }
    throw new Error("That picture is too detailed to use as a logo. Try a simpler one.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function PriceRow({
  piece,
  rules,
  onSaved,
}: {
  piece: StorePiece;
  rules: MyStore["rules"];
  onSaved: (next: StorePiece) => void;
}) {
  const id = useId();
  const [text, setText] = useState(piece.priceCents != null ? String(piece.priceCents / 100) : "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const asked = dollarsToCents(text);
  const keep = piece.makingCents != null ? keepFor(asked, piece.makingCents, rules) : null;
  const low = piece.floorCents != null && asked < piece.floorCents;
  const changed = asked !== piece.priceCents;
  if (piece.priceCents == null)
    return (
      <li className="border-2 border-line p-3 text-sm text-muted">
        {piece.title}: the printer has no price for this piece right now.
      </li>
    );
  return (
    <li className="grid grid-cols-[4rem_1fr] gap-3 border-2 border-ink bg-surface p-3">
      {piece.mockupUrl ? (
        <img src={piece.mockupUrl} alt="" className="h-16 w-16 object-cover" loading="lazy" />
      ) : (
        <span className="h-16 w-16" style={{ background: piece.colorHex }} />
      )}
      <form
        className="grid min-w-0 gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || low || !changed) return;
          setBusy(true);
          setMessage("");
          void setMyPiecePrice({ data: { designId: piece.id, priceCents: asked } })
            .then((price) => {
              onSaved({ ...piece, ...price, priceCents: price.unitCents });
              setMessage("Saved. Every size moves with it.");
            })
            .catch((reason: unknown) =>
              setMessage(reason instanceof Error ? reason.message : "The price did not save."),
            )
            .finally(() => setBusy(false));
        }}
      >
        <label htmlFor={id} className="min-w-0 truncate font-bold">
          {piece.title}{" "}
          <span className="font-normal text-muted">
            · {piece.productName}, size {piece.sizeLabel}
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <span aria-hidden="true">$</span>
          <input
            id={id}
            inputMode="decimal"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="h-11 w-24 rounded-md border-2 border-ink bg-cream px-2 text-base text-fg"
            aria-describedby={`${id}-hint`}
          />
          <Button type="submit" variant="ghost" disabled={busy || low || !changed}>
            {busy ? "Saving" : "Save price"}
          </Button>
        </div>
        <p id={`${id}-hint`} className="text-sm text-muted">
          {low && piece.floorCents != null
            ? `The lowest you can go is ${formatMoney(piece.floorCents)}, or you'd lose money.`
            : keep != null
              ? `You keep about ${formatMoney(Math.max(0, keep))} a piece after making it${rules.houseBps > 0 ? ", the card fee and the site's cut" : " and the card fee"}, with room for the fee on shipping. Site price ${formatMoney(piece.siteCents ?? 0)}.`
              : null}
        </p>
        {message ? (
          <p role="status" className="text-sm">
            {message}
          </p>
        ) : null}
      </form>
    </li>
  );
}

/** Refunds, disputes and stitch file fees, said only when there is some. */
export function MoneyBack({
  earnings,
}: {
  earnings: Pick<MyStore["earnings"], "takenBackCents" | "disputedCents"> & { stitchFeesCents?: number };
}) {
  const fees = earnings.stitchFeesCents ?? 0;
  if (earnings.takenBackCents <= 0 && earnings.disputedCents <= 0 && fees <= 0) return null;
  return (
    <ul className="mt-2 text-sm text-muted">
      {earnings.takenBackCents > 0 ? <li>Taken back for refunds: {formatMoney(earnings.takenBackCents)}</li> : null}
      {earnings.disputedCents > 0 ? (
        <li>Held while a buyer disputes a charge: {formatMoney(earnings.disputedCents)}</li>
      ) : null}
      {fees > 0 ? <li>Stitch file fees taken: {formatMoney(fees)}</li> : null}
    </ul>
  );
}

export function StoreEditor({ store, shop }: { store: MyStore; shop: Shop }) {
  const [saved, setSaved] = useState<StoreLook>(store.look);
  const [look, setLook] = useState<StoreLook>(store.look);
  const [pieces, setPieces] = useState(store.pieces);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [describe, setDescribe] = useState("");
  const [thinking, setThinking] = useState(false);
  const [describeNote, setDescribeNote] = useState("");
  const [logoNote, setLogoNote] = useState("");
  const dirty = useMemo(() => JSON.stringify(look) !== JSON.stringify(saved), [look, saved]);
  const set = (patch: Partial<StoreLook>) =>
    setLook((current) => cleanLook({ ...current, ...patch }));
  const [accentText, setAccentText] = useState(store.look.accent);

  useEffect(() => setAccentText(look.accent), [look.accent]);

  const lead = look.lead.flatMap((id) => shop.pieces.find((piece) => piece.id === id) ?? []);
  const maker = { ...shop.maker, isMe: false };

  return (
    <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
      <div className="order-2 grid gap-5 lg:order-1">
        <section aria-labelledby="earned" className="border-2 border-ink bg-surface p-4">
          <h2 id="earned" className="font-display text-sm tracking-wide uppercase">
            Earned so far
          </h2>
          {store.kind === "house" ? (
            <p className="mt-2 text-muted">This is a house store, so its sales go to the label.</p>
          ) : (
            <>
              {store.earnings.practice ? (
                <p className="mt-2 inline-block border-2 border-ink px-2 py-0.5 font-display text-[0.68rem] tracking-widest uppercase">
                  Practice
                </p>
              ) : null}
              <p className="mt-2 font-display text-4xl leading-none tabular-nums">
                {formatMoney(store.earnings.owedCents)}
              </p>
              <p className="mt-2 text-sm text-muted">
                Owed to you from {store.earnings.piecesSold}{" "}
                {store.earnings.piecesSold === 1 ? "piece" : "pieces"} sold
                {store.earnings.waitingCents > 0
                  ? `, plus ${formatMoney(store.earnings.waitingCents)} waiting on payment`
                  : ""}
                .{" "}
                {store.earnings.practice
                  ? "The shop is in test mode, so these are practice orders, not real money."
                  : "Payouts aren't switched on yet. Every sale is written down, and you'll be paid from this record once they are."}
              </p>
              <MoneyBack earnings={store.earnings} />
            </>
          )}
        </section>

        <section aria-labelledby="look" className="grid gap-4 border-2 border-ink bg-surface p-4">
          <h2 id="look" className="font-display text-sm tracking-wide uppercase">
            Your store's look
          </h2>

          <Field
            label="Describe it, and Claude styles it"
            hint={
              describeNote || "Say the mood in a sentence. You'll see it before anything is saved."
            }
          >
            <textarea
              value={describe}
              maxLength={DESCRIBE_MAX}
              onChange={(event) => setDescribe(event.target.value)}
              rows={3}
              placeholder="Same woman at church, in traffic, and at 2 a.m. Red only where it counts."
              className="w-full rounded-md border-2 border-ink bg-cream p-3 text-base text-fg"
              aria-label="Describe your store"
            />
            <Button
              variant="ghost"
              disabled={thinking || describe.trim().length < 3}
              onClick={() => {
                setThinking(true);
                setDescribeNote("");
                void describeMyStore({ data: { description: describe, current: look } })
                  .then((result) => {
                    if (result.ok) {
                      setLook(result.look);
                      setDescribeNote(
                        `Here's Claude's take, in the preview. Save it to keep it. ${result.textLeft} AI asks left today.`,
                      );
                    } else if (result.kind === "limit") {
                      setDescribeNote(
                        "You've used today's AI asks. Pick by hand below, or try tomorrow.",
                      );
                    } else if (result.kind === "unavailable") {
                      setDescribeNote("Claude isn't switched on here. Pick by hand below.");
                    } else {
                      setDescribeNote(
                        "Claude didn't come back with a look. Try saying it another way.",
                      );
                    }
                  })
                  .catch((reason: unknown) =>
                    setDescribeNote(reason instanceof Error ? reason.message : "That didn't work."),
                  )
                  .finally(() => setThinking(false));
              }}
            >
              {thinking ? "Styling" : "Style it for me"}
            </Button>
          </Field>

          <Field label="Ground">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(GROUNDS) as Ground[]).map((key) => (
                <Choice
                  key={key}
                  name="ground"
                  checked={look.ground === key}
                  onPick={() => set({ ground: key })}
                >
                  <span
                    aria-hidden="true"
                    className="inline-block h-5 w-5 border-2 border-ink"
                    style={{ background: GROUNDS[key].hex }}
                  />
                  {GROUNDS[key].label}
                </Choice>
              ))}
            </div>
          </Field>

          <Field
            label="Accent"
            hint={
              accentReads(accentText, look.ground)
                ? "Your accent colours the banner, the awning edge and the counts."
                : `That colour is too faint on ${GROUNDS[look.ground].label.toLowerCase()}, so the page uses ${readableAccent(accentText, look.ground)}.`
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              {QUICK_ACCENTS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Accent ${hex}`}
                  aria-pressed={look.accent === hex}
                  onClick={() => set({ accent: hex })}
                  className={`h-11 w-11 border-2 ${look.accent === hex ? "border-accent outline-2 outline-fg" : "border-ink"}`}
                  style={{ background: hex }}
                />
              ))}
              <label className="chip inline-flex min-h-11 items-center gap-2">
                Any colour
                <input
                  type="color"
                  value={/^#[0-9a-f]{6}$/i.test(accentText) ? accentText : "#e0182d"}
                  onChange={(event) => {
                    setAccentText(event.target.value);
                    set({ accent: event.target.value });
                  }}
                  className="h-7 w-9 cursor-pointer border-0 bg-transparent p-0"
                />
              </label>
            </div>
          </Field>

          <Field label="Type">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(FONTS) as Font[]).map((key) => (
                <Choice
                  key={key}
                  name="font"
                  checked={look.font === key}
                  onPick={() => set({ font: key })}
                >
                  <span style={{ fontFamily: FONTS[key].stack }} className="text-lg leading-none">
                    {FONTS[key].label}
                  </span>
                </Choice>
              ))}
            </div>
          </Field>

          <Field label="Awning">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(AWNINGS) as Awning[]).map((key) => (
                <Choice
                  key={key}
                  name="awning"
                  checked={look.awning === key}
                  onPick={() => set({ awning: key })}
                >
                  {AWNINGS[key]}
                </Choice>
              ))}
            </div>
          </Field>

          <Field
            label="Banner line"
            hint={`${look.banner.length} of ${BANNER_MAX}. One line under your name.`}
          >
            <input
              value={look.banner}
              maxLength={BANNER_MAX}
              onChange={(event) =>
                setLook((current) => ({ ...current, banner: event.target.value }))
              }
              onBlur={() => set({})}
              className="h-12 w-full rounded-md border-2 border-ink bg-cream px-3 text-base text-fg"
              aria-label="Banner line"
            />
          </Field>

          <Field
            label="Logo"
            hint={
              logoNote || "Shown in place of your crown. A PNG with a clear background looks best."
            }
          >
            <div className="flex flex-wrap items-center gap-3">
              {look.logo ? (
                <img
                  src={look.logo}
                  alt="Your logo"
                  className="h-16 w-16 border-2 border-ink object-contain"
                />
              ) : null}
              <label className="chip inline-flex min-h-11 cursor-pointer items-center">
                {look.logo ? "Change logo" : "Add a logo"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    setLogoNote("");
                    void logoFromFile(file)
                      .then((logo) => set({ logo }))
                      .catch((reason: unknown) =>
                        setLogoNote(
                          reason instanceof Error ? reason.message : "That picture didn't load.",
                        ),
                      );
                  }}
                />
              </label>
              {look.logo ? (
                <Button variant="quiet" onClick={() => set({ logo: null })}>
                  Remove
                </Button>
              ) : null}
            </div>
          </Field>

          <Field
            label={`In the window (up to ${LEAD_MAX})`}
            hint={
              shop.pieces.length === 0
                ? "Publish a piece from the studio first."
                : "These hang first, big, on your store page."
            }
          >
            <div className="grid gap-2">
              {shop.pieces.map((piece) => {
                const on = look.lead.includes(piece.id);
                const full = !on && look.lead.length >= LEAD_MAX;
                return (
                  <label
                    key={piece.id}
                    className={`flex min-h-11 items-center gap-3 ${full ? "opacity-50" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={full}
                      onChange={() =>
                        set({
                          lead: on
                            ? look.lead.filter((id) => id !== piece.id)
                            : [...look.lead, piece.id],
                        })
                      }
                      className="h-5 w-5"
                    />
                    {piece.title}
                  </label>
                );
              })}
            </div>
          </Field>

          <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 border-2 border-ink bg-bg p-3">
            <Button
              disabled={!dirty || saving}
              onClick={() => {
                setSaving(true);
                setStatus("");
                void saveMyLook({ data: { look } })
                  .then((next) => {
                    setSaved(next);
                    setLook(next);
                    setStatus("Saved. Your store page wears it now.");
                  })
                  .catch((reason: unknown) =>
                    setStatus(reason instanceof Error ? reason.message : "The look did not save."),
                  )
                  .finally(() => setSaving(false));
              }}
            >
              {saving ? "Saving" : "Save the look"}
            </Button>
            {dirty ? (
              <Button variant="quiet" onClick={() => setLook(saved)}>
                Undo changes
              </Button>
            ) : null}
            <span role="status" className="text-sm">
              {status}
            </span>
          </div>
        </section>

        <section aria-labelledby="prices" className="grid gap-3 border-2 border-ink bg-surface p-4">
          <h2 id="prices" className="font-display text-sm tracking-wide uppercase">
            Your prices
          </h2>
          <p className="text-sm text-muted">
            Set one price per piece, for the size you made it in. Bigger sizes add what the printer
            charges for them. You can't go below the price where you'd lose money.
          </p>
          {pieces.length === 0 ? (
            <p className="text-muted">Nothing on the rack yet.</p>
          ) : (
            <ul className="grid gap-2">
              {pieces.map((piece) => (
                <PriceRow
                  key={piece.id}
                  piece={piece}
                  rules={store.rules}
                  onSaved={(next) =>
                    setPieces((current) =>
                      current.map((item) => (item.id === next.id ? next : item)),
                    )
                  }
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="preview" className="order-1 lg:sticky lg:top-4 lg:order-2">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="preview" className="font-display text-sm tracking-wide uppercase">
            Live preview {dirty ? <span className="text-muted">(not saved)</span> : null}
          </h2>
          <Link
            to="/m/$handle"
            params={{ handle: store.handle }}
            className="chip inline-flex min-h-11 items-center"
          >
            Open my store
          </Link>
        </div>
        <div inert className="pointer-events-none select-none">
          <ShopWindow maker={maker} pieces={shop.pieces} look={look} action={null} />
          {lead.length > 0 ? (
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {lead.map((piece) => (
                <RackCard key={piece.id} piece={piece} showMaker={false} />
              ))}
            </div>
          ) : null}
        </div>
        {store.kind === "house" ? (
          <div className="mt-3">
            <Note>This is a house store. Its look only shows on this store's page.</Note>
          </div>
        ) : null}
      </section>
    </div>
  );
}
