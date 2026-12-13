import { useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useBlocker } from "@tanstack/react-router";
import { ClaudeMeter } from "@/components/ai/claude-meter";
import { useClaudeDayState } from "@/components/ai/use-claude-day";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { FRONT_VIEWS, StoreFront } from "@/components/makers/fronts/store-front";
import { ProfileForm } from "@/components/makers/profile-form";
import { Note } from "@/components/studio/shell";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/pod/money";
import { dollarsToCents } from "@/lib/made/math";
import { STORE_FRONTS } from "@/lib/brand/fronts";
import type { makerPage } from "@/lib/social/api";
import { faceWithLook, storeFace } from "@/lib/social/store-face";
import type { MakerProfile } from "@/lib/social/types";
import { describeMyStore, saveMyKit, setMyPiecePrice } from "@/lib/stores/api";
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
  inkAccent,
  type Awning,
  type Font,
  type Ground,
  type StoreLook,
} from "@/lib/stores/look";
import type { MyStore, StorePiece } from "@/lib/stores/my-store.server";
import { keepFor } from "@/lib/stores/pricing";
import { BlankPickerRow, PickedBlanks } from "./blank-picker-row";
import {
  HOUSE_RED,
  Locked,
  TAGLINE_MAX,
  colourName,
  draftFromKit,
  withTypedWord,
  kitWithDraft,
  type KitDraft,
} from "./brand-draft";
import { AccentSwatches, ExtraSwatches, PaletteStrip } from "./palette-picker";
import { HangTag, SectionHead, Words } from "./sheet-parts";
import { SpotPicker } from "./spot-picker";

type Shop = Exclude<Awaited<ReturnType<typeof makerPage>>, { moved: string }>;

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
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-2 font-display text-[0.68rem] tracking-[0.16em] text-muted uppercase">
        {label}
      </legend>
      {children}
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
    </fieldset>
  );
}

function Choice({
  name,
  value,
  checked,
  onPick,
  className = "chip inline-flex min-h-11 items-center gap-2",
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  onPick: () => void;
  className?: string;
  children: ReactNode;
}) {
  const locked = useContext(Locked);
  return (
    <label
      className={`${className} ${locked ? "cursor-not-allowed" : "cursor-pointer"} ${checked ? "chip-on" : ""} has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-fg`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={locked}
        onChange={onPick}
        className="sr-only"
      />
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
            className="h-11 w-24 rounded-md border-2 border-ink bg-sunk px-2 text-base text-fg"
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

/** The four store faces, each as a row with a sample line set in it. */
function FaceRows({
  name,
  value,
  sample,
  onPick,
}: {
  name: string;
  value: Font;
  sample: string;
  onPick: (font: Font) => void;
}) {
  return (
    <div className="grid gap-1.5">
      {(Object.keys(FONTS) as Font[]).map((key) => (
        <Choice
          key={key}
          name={name}
          value={key}
          checked={value === key}
          onPick={() => onPick(key)}
          className="flex min-h-12 min-w-0 items-baseline justify-between gap-3 border-2 border-ink bg-surface px-3 py-2"
        >
          <span
            className="min-w-0 truncate text-xl leading-tight"
            style={{ fontFamily: FONTS[key].stack }}
          >
            {sample}
          </span>
          <span className="shrink-0 font-display text-[0.68rem] tracking-[0.16em] uppercase">
            {FONTS[key].label}
          </span>
        </Choice>
      ))}
    </div>
  );
}

export function StoreEditor({
  store,
  shop,
  onProfile,
}: {
  store: MyStore;
  shop: Shop;
  /** After a name or handle save, so the page heading follows. */
  onProfile: (next: MakerProfile) => void;
}) {
  const locked = store.kitLocked;
  const [saved, setSaved] = useState({ look: store.look, kit: store.kit });
  const [own, setLook] = useState<StoreLook>(store.look);
  const [draft, setDraftNow] = useState<KitDraft>(() => draftFromKit(store.kit));
  const [typedWord, setTypedWord] = useState("");
  const [maker, setMaker] = useState(shop.maker);
  const [pieces, setPieces] = useState(store.pieces);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [describe, setDescribe] = useState("");
  const [thinking, setThinking] = useState(false);
  const [describeNote, setDescribeNote] = useState("");
  const { user } = useCurrentUserState();
  const { day: claudeDay, showDay: setClaudeDay } = useClaudeDayState(user?.id ?? null);
  const [logoNote, setLogoNote] = useState("");
  const savedDraft = useMemo(() => draftFromKit(saved.kit), [saved.kit]);
  // What Save sends: a word typed but never added still counts.
  const sending = withTypedWord(draft, typedWord);
  const dirty = JSON.stringify([own, sending]) !== JSON.stringify([saved.look, savedDraft]);
  // Any edit is news after a save, so the last save's word goes.
  const set = (patch: Partial<StoreLook>) => {
    setStatus("");
    setLook((current) => cleanLook({ ...current, ...patch }));
  };
  const setDraft = (patch: Partial<KitDraft>) => {
    setStatus("");
    setDraftNow((current) => ({ ...current, ...patch }));
  };
  // The phone's save bar shows only while something is unsaved. It covers the screen's
  // bottom edge, so the app's root grows by its height after the footer.
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const barShown = dirty;
  const [barHeight, setBarHeight] = useState(0);
  const [roomHost, setRoomHost] = useState<HTMLElement | null>(null);
  useEffect(() => setBarHeight(bar.current?.offsetHeight ?? 0), [barShown, status, saving]);
  useEffect(() => {
    // Body's own child that holds this page: the room joins it after the footer, so it
    // shares a stacking order with the bar and paints under it.
    let node: HTMLElement | null = root.current;
    while (node?.parentElement && node.parentElement !== document.body) node = node.parentElement;
    setRoomHost(node);
  }, []);
  // Leaving with unsaved changes asks first, by link, back button, reload or closing the tab.
  useBlocker({
    shouldBlockFn: () => !window.confirm("Leave without saving? Your brand changes will be lost."),
    enableBeforeUnload: dirty,
    disabled: !dirty,
  });

  const kit = saved.kit;
  // A locked kit shows its own colours, faces and mark; only the banner and the window change.
  const look: StoreLook = locked
    ? {
        ...own,
        ground: kit.store.ground,
        accent: kit.palette.accent,
        font: kit.type.display,
        awning: kit.store.awning,
        logo: kit.marks.primary ?? null,
      }
    : own;
  const face = locked
    ? storeFace(kit)
    : { ...faceWithLook(storeFace(kitWithDraft(kit, draft)), own), body: draft.typeBody };
  const lockNote =
    locked === "house"
      ? "This brand's kit ships with the site."
      : "Saved by a newer version of the site. Reload.";

  const save = () => {
    setSaving(true);
    setStatus("");
    void saveMyKit({ data: { look: own, kit: sending } })
      .then((next) => {
        setSaved({ look: next.look, kit: next.kit });
        setLook(next.look);
        setDraftNow(draftFromKit(next.kit));
        setTypedWord("");
        // A house kit never saves from here, so its false is no news.
        setStatus(
          next.kitSaved || locked
            ? "Saved. Your store page wears it now."
            : "Your look saved. The rest of your brand was changed somewhere newer; reload to see it.",
        );
      })
      .catch((reason: unknown) =>
        setStatus(reason instanceof Error ? reason.message : "The brand did not save."),
      )
      .finally(() => setSaving(false));
  };

  return (
    <div
      ref={root}
      className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-start lg:gap-8"
    >
      <div className={`order-2 grid min-w-0 gap-5 lg:order-1 ${barShown ? "max-lg:pb-24" : ""}`}>
        <Sheet locked={locked !== null} saving={saving}>
          <div className="-mx-4 -mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 bg-ink px-4 py-2 text-bg sm:-mx-5 sm:-mt-5 sm:px-5">
            <h2 id="look" className="font-display text-[0.68rem] tracking-[0.16em] uppercase">
              Brand sheet
            </h2>
            <p className="min-w-0 truncate font-display text-[0.68rem] tracking-[0.16em] uppercase">
              {maker.name} · @{maker.handle}
            </p>
          </div>

          <SectionHead n="01" title="Name" summary={`@${maker.handle}`} first />
          <p className="text-sm text-muted">
            Name, handle and bio save on their own, with their button.
          </p>
          <ProfileForm
            profile={maker}
            bare
            onSaved={(next) => {
              setMaker((current) => ({ ...current, ...next }));
              onProfile(next);
            }}
          />

          <SectionHead n="02" title="Mark" summary={look.logo ? "On file" : "Initials"} />
          {locked ? <LockNote text={lockNote} /> : null}
          <Field
            label="Your mark"
            hint={
              logoNote ||
              "One mark. Your store page and hang tags wear it. A PNG with a clear background looks best."
            }
          >
            <div className="flex flex-wrap items-center gap-3">
              <HangTag name={maker.name} mark={look.logo} font={look.font} />
              <label
                className="chip inline-flex min-h-11 cursor-pointer items-center"
                hidden={!!locked}
              >
                {look.logo ? "Change the mark" : "Add a mark"}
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
              {look.logo && !locked ? (
                <Button variant="quiet" onClick={() => set({ logo: null })}>
                  Remove
                </Button>
              ) : null}
            </div>
          </Field>

          <SectionHead
            n="03"
            title="Palette"
            summary={`${GROUNDS[look.ground].label} · ${colourName(look.accent, store.choices) ?? (look.accent === HOUSE_RED ? "House red" : "Not an ink")}${draft.extra.length ? ` +${draft.extra.length}` : ""}`}
          />
          <Field
            label="Ground"
            hint={`Ink · ${look.ground === "bone" ? "Black" : "Bone"}. It follows the ground, so type always reads.`}
          >
            <div className="flex flex-wrap gap-2">
              {(Object.keys(GROUNDS) as Ground[]).map((key) => (
                <Choice
                  key={key}
                  name="ground"
                  value={key}
                  checked={look.ground === key}
                  // An accent that stops reading moves to the nearest ink that does.
                  onPick={() =>
                    set({
                      ground: key,
                      accent: accentReads(look.accent, key)
                        ? look.accent
                        : inkAccent(look.accent, key),
                    })
                  }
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
            hint="One colour for the banner, the tape and the counts. It has to read on the ground."
          >
            <AccentSwatches look={look} draft={draft} choices={store.choices} set={set} />
          </Field>
          <Field
            label="Also prints in"
            hint="Up to five. Inks first, then the blanks you picked in 04."
          >
            <ExtraSwatches draft={draft} choices={store.choices} setDraft={setDraft} />
          </Field>
          <PaletteStrip look={look} draft={draft} choices={store.choices} />

          <SectionHead
            n="04"
            title="Blanks"
            summary={
              draft.garmentColors.length ? `${draft.garmentColors.length} picked` : "Every colour"
            }
          />
          <Field label="Your blanks" hint="Your pick is saved with your brand.">
            <PickedBlanks draft={draft} choices={store.choices} setDraft={setDraft} />
          </Field>
          <BlankPickerRow draft={draft} choices={store.choices} setDraft={setDraft} />

          <SectionHead
            n="05"
            title="Type"
            summary={`${FONTS[look.font].label} / ${FONTS[draft.typeBody].label}`}
          />
          <Field label="Headline face">
            <FaceRows
              name="font"
              value={look.font}
              sample={maker.name}
              onPick={(font) => set({ font })}
            />
          </Field>
          <Field label="Body face">
            <FaceRows
              name="body"
              value={draft.typeBody}
              sample={draft.tagline || "Your tagline sits here."}
              onPick={(typeBody) => setDraft({ typeBody })}
            />
          </Field>

          <SectionHead
            n="06"
            title="Voice"
            summary={draft.avoidWords.length ? `${draft.avoidWords.length} words out` : undefined}
          />
          <Field
            label="Tagline"
            hint={`${draft.tagline.length} of ${TAGLINE_MAX}. ${draft.front === "corner" ? "It shows under your name on the poster front; the corner store doesn't hang it." : "The big line under your name on the poster."}`}
          >
            <input
              value={draft.tagline}
              disabled={locked !== null}
              maxLength={TAGLINE_MAX}
              onChange={(event) => setDraft({ tagline: event.target.value })}
              className="h-12 w-full rounded-md border-2 border-ink bg-sunk px-3 text-base text-fg"
              aria-label="Tagline"
            />
          </Field>
          <Field label="Words we never say" hint="Tap a word to let it back in.">
            <Words
              draft={draft}
              setDraft={setDraft}
              typed={typedWord}
              setTyped={(typed) => {
                setStatus("");
                setTypedWord(typed);
              }}
            />
          </Field>
          <Field
            label="Banner line"
            hint={`${look.banner.length} of ${BANNER_MAX}. ${draft.front === "corner" ? "One line under your name, on the shop sign." : "The small line above your name on the poster."}`}
          >
            <input
              value={look.banner}
              maxLength={BANNER_MAX}
              onChange={(event) => {
                setStatus("");
                setLook((current) => ({ ...current, banner: event.target.value }));
              }}
              onBlur={() => set({})}
              className="h-12 w-full rounded-md border-2 border-ink bg-sunk px-3 text-base text-fg"
              aria-label="Banner line"
            />
          </Field>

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
              className="w-full rounded-md border-2 border-ink bg-sunk p-3 text-base text-fg"
              aria-label="Describe your store"
            />
            <Button
              variant="ghost"
              disabled={thinking || describe.trim().length < 3 || locked !== null}
              onClick={() => {
                setThinking(true);
                setDescribeNote("");
                void describeMyStore({ data: { description: describe, current: look } })
                  .then((result) => {
                    if (result.claudeDay) setClaudeDay(result.claudeDay);
                    if (result.ok) {
                      setStatus("");
                      setLook(result.look);
                      setDescribeNote(
                        result.claudeDay
                          ? "Here's Claude's take, in the preview. Save it to keep it."
                          : `Here's Claude's take, in the preview. Save it to keep it. ${result.textLeft} AI asks left today.`,
                      );
                    } else if (result.kind === "limit") {
                      setDescribeNote(
                        "You've used today's AI asks. Pick by hand, or try tomorrow.",
                      );
                    } else if (result.kind === "unavailable") {
                      setDescribeNote("Claude isn't switched on here. Pick by hand.");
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
            <ClaudeMeter day={claudeDay} grokTakesOver={false} />
          </Field>

          <SectionHead
            n="07"
            title="Where the mark goes"
            summary={draft.markSpots.length ? `${draft.markSpots.length} spots` : "None set"}
          />
          <SpotPicker draft={draft} choices={store.choices} setDraft={setDraft} />

          <SectionHead n="08" title="Store front" summary={FRONT_VIEWS[draft.front]?.label} />
          <Field label="Store front">
            <div className="grid gap-2 sm:grid-cols-2">
              {STORE_FRONTS.filter((id) => FRONT_VIEWS[id]).map((id) => (
                <Choice
                  key={id}
                  name="front"
                  value={id}
                  checked={draft.front === id}
                  onPick={() => setDraft({ front: id })}
                  className="grid min-h-11 content-start gap-1 border-2 border-ink bg-surface p-3"
                >
                  <span className="font-display text-lg leading-none uppercase">
                    {FRONT_VIEWS[id]?.label}
                  </span>
                  <span className="text-sm">{FRONT_VIEWS[id]?.note}</span>
                </Choice>
              ))}
            </div>
          </Field>
          {draft.front === "corner" ? (
            <Field label="Awning">
              <div className="flex flex-wrap gap-2">
                {(Object.keys(AWNINGS) as Awning[]).map((key) => (
                  <Choice
                    key={key}
                    name="awning"
                    value={key}
                    checked={look.awning === key}
                    onPick={() => set({ awning: key })}
                  >
                    {AWNINGS[key]}
                  </Choice>
                ))}
              </div>
            </Field>
          ) : null}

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
        </Sheet>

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

      <aside
        aria-labelledby="preview"
        className="order-1 grid min-w-0 gap-3 lg:sticky lg:top-4 lg:order-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="preview" className="font-display text-sm tracking-wide uppercase">
            Live preview {dirty ? <span className="text-muted">(not saved)</span> : null}
          </h2>
          <Link
            to="/m/$handle"
            params={{ handle: maker.handle }}
            className="chip inline-flex min-h-11 items-center"
          >
            Open my store
          </Link>
        </div>
        {/* The phone's bar goes once all is saved, so its word shows up here. */}
        <p role="status" className="text-sm empty:hidden lg:hidden">
          {dirty ? "" : status}
        </p>
        {/* The scroll box wraps the inert front, so a thumb can still scroll it. */}
        <div className="max-h-[22rem] overflow-y-auto overscroll-contain border-2 border-ink lg:max-h-[calc(100dvh-13rem)]">
          <div inert className="pointer-events-none select-none">
            <StoreFront
              face={face}
              look={own}
              maker={{ ...maker, isMe: false }}
              pieces={shop.pieces}
              action={null}
              compact
            />
          </div>
        </div>
        {/* On a phone the bar sits on the screen's bottom edge while there is something to say. */}
        <div
          ref={bar}
          className={`fixed inset-x-0 bottom-0 z-30 flex flex-wrap items-center gap-2 border-t-2 border-ink bg-bg p-3 lg:static lg:z-auto lg:border-2 ${barShown ? "" : "max-lg:hidden"}`}
        >
          <Button disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving" : "Save the brand"}
          </Button>
          {dirty ? (
            <Button
              variant="quiet"
              disabled={saving}
              onClick={() => {
                setStatus("");
                setLook(saved.look);
                setDraftNow(savedDraft);
                setTypedWord("");
              }}
            >
              Undo changes
            </Button>
          ) : null}
          <span role="status" className="min-w-0 text-sm">
            {status}
          </span>
        </div>
        {/* Room after the footer, inside the app's root, so its last line scrolls clear of the bar. */}
        {barShown && roomHost
          ? createPortal(
              <div
                aria-hidden="true"
                data-save-bar-room=""
                className="pointer-events-none lg:hidden"
                style={{ height: `max(${barHeight}px, 5rem)` }}
              />,
              roomHost,
            )
          : null}
        {store.kind === "house" ? (
          <Note>
            This is a house store. Its kit ships with the site; the banner and the window save here.
          </Note>
        ) : null}
      </aside>
    </div>
  );
}

/**
 * The brand sheet. Inside a locked kit, every pick reads the lock. While a save is out the
 * whole sheet is disabled, so nothing typed meanwhile is lost when the answer comes back.
 */
function Sheet({
  locked,
  saving,
  children,
}: {
  locked: boolean;
  saving: boolean;
  children: ReactNode;
}) {
  return (
    <Locked.Provider value={locked}>
      <section aria-busy={saving} className="border-2 border-ink bg-surface p-4 sm:p-5">
        <fieldset aria-labelledby="look" disabled={saving} className="grid min-w-0 gap-4">
          {children}
        </fieldset>
      </section>
    </Locked.Provider>
  );
}

function LockNote({ text }: { text: string }) {
  return (
    <p role="note" className="border-2 border-ink bg-sunk px-3 py-2 font-display text-sm uppercase">
      {text}
    </p>
  );
}
