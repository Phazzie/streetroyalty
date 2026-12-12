import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, notFound, useLocation, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { ClashBadge } from "@/components/rack/clash-badge";
import { CrownButton } from "@/components/rack/crown-button";
import { FamilyTree } from "@/components/rack/family-tree";
import { FollowButton } from "@/components/rack/follow-button";
import { MakerLine } from "@/components/rack/maker-line";
import { MoneySplit } from "@/components/rack/money-split";
import { PieceOptions } from "@/components/rack/piece-options";
import { PieceTag } from "@/components/rack/piece-tag";
import { RackCard } from "@/components/rack/rack-card";
import { RemixButton } from "@/components/rack/remix-button";
import { ReportLink } from "@/components/rack/report-link";
import { ScanStrip } from "@/components/rack/scan-strip";
import { TryOn } from "@/components/rack/try-on";
import { Note, StudioShell } from "@/components/studio/shell";
import { getCardFee } from "@/lib/made/money-api";
import { formatMoney } from "@/lib/pod/money";
import { houseBlank, houseBlankByPrintfulId } from "@/lib/pod/house-blanks";
import { SignInCall } from "@/components/ai/sign-in-call";
import { useAiPrompt } from "@/components/ai/use-paid-ai";
import { isUnauthorized } from "@/lib/ai/access";
import { printNote } from "@/lib/ai/api";
import { localPrintNote } from "@/lib/ai/local";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { makerPage, rackPiece } from "@/lib/social/api";
import { cartAdd } from "@/lib/studio/api";
import { pageTitle } from "@/lib/brand/platform";
import { pieceHead, pieceMeta } from "@/lib/site/heads";
import { createSingleFlight } from "@/lib/ui/single-flight";

/** Set by a signed-out Add to cart, so only that tap is finished after sign-in. */
const ADD_MARK = "sr-add-after-sign-in";

type PieceSearch = { size?: string; via?: string; add?: "1" };

export const Route = createFileRoute("/rack/$slug")({
  // size and add carry a signed-out tap through sign-in; via=tag is read by ScanStrip. The router
  // reads ?add=1 and a numeric Printful variant id as numbers, so those come back as text.
  validateSearch: (search: Record<string, unknown>): PieceSearch => {
    const short = (value: unknown) => {
      const text = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
      return typeof text === "string" && text && text.length <= 40 ? text : undefined;
    };
    const size = short(search.size);
    const via = short(search.via);
    const add = short(search.add) === "1";
    return { ...(size ? { size } : {}), ...(via ? { via } : {}), ...(add ? { add: "1" as const } : {}) };
  },
  component: ProductPage,
  notFoundComponent: PieceNotFound,
  // The card fee in use (without it the money bar falls back to today's default rate) and
  // the piece's name for the tab and link previews. A piece that isn't on the rack is a 404.
  // When the name read itself fails, the page still opens and the browser fetch says why.
  loader: async ({ params }) => {
    const [cardFee, head] = await Promise.all([
      getCardFee().catch((error: unknown) => {
        // Said in the server log only, so a broken fee read isn't invisible.
        if (typeof window === "undefined") {
          console.warn("[money] card fee did not load; the piece page shows the default", error);
        }
        return null;
      }),
      pieceHead({ data: { slug: params.slug } }).catch(() => undefined),
    ]);
    if (head === null) throw notFound();
    return { cardFee, head: head ?? null };
  },
  head: ({ loaderData }) => ({
    meta: loaderData?.head
      ? pieceMeta(loaderData.head)
      : loaderData
        ? []
        : [{ title: pageTitle("Off the rack") }],
  }),
});

/** A piece that left the rack, or never was. A printed tag links here with ?via=tag. */
function OffTheRack({ viaTag }: { viaTag: boolean }) {
  return (
    <div className="empty-state grid max-w-xl gap-3">
      <h1 className="font-display text-3xl leading-none uppercase">Off the rack</h1>
      <p className="text-muted">
        <span className="bg-surface box-decoration-clone">
          This piece isn't on the rack any more. Its maker took it down, or the link lost a letter
          on the way.
        </span>
      </p>
      {viaTag ? (
        <p className="text-muted">
          <span className="bg-surface box-decoration-clone">
            If you're wearing one, it's still yours. The tag just has nowhere to point now.
          </span>
        </p>
      ) : null}
      <p>
        <Link to="/rack" className="chip">
          Back to the rack
        </Link>
      </p>
    </div>
  );
}

/** The server found no such piece: the same words, answered as a 404. */
function PieceNotFound() {
  const { via } = useLocation().search as { via?: unknown };
  return (
    <StudioShell current="/rack">
      <OffTheRack viaTag={via === "tag"} />
    </StudioShell>
  );
}

type Piece = Awaited<ReturnType<typeof rackPiece>>;
type Shop = Exclude<Awaited<ReturnType<typeof makerPage>>, { moved: string }>;

function ProductPage() {
  const { slug } = Route.useParams();
  const search = Route.useSearch();
  // The size in the link right now: a piece opened without a remount must not keep the last one's.
  const linkSize = useRef(search.size);
  useEffect(() => {
    linkSize.current = search.size;
  }, [search.size]);
  const { cardFee } = Route.useLoaderData();
  const navigate = useNavigate();
  const { user, isPending } = useCurrentUserState();
  const ai = useAiPrompt();
  const [piece, setPiece] = useState<Piece | null>(null);
  const [shop, setShop] = useState<Shop | null>(null);
  const [variantId, setVariantId] = useState("");
  const [error, setError] = useState("");
  const [viaTag, setViaTag] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [cartError, setCartError] = useState("");
  const [advice, setAdvice] = useState("");
  const flight = useRef(createSingleFlight());
  const viewerId = user?.id ?? "";

  useEffect(() => {
    if (isPending) return;
    let live = true;
    setError("");
    void rackPiece({ data: { slug } })
      .then((next) => {
        if (!live) return;
        setPiece(next);
        // A size in the link (back from sign-in) first. The saved size can sell out at Printful: start on one still made.
        const made = (id: string | undefined) => next.sizes.some((item) => item.variantId === id);
        setVariantId(
          made(linkSize.current) ? (linkSize.current ?? "") : made(next.variantId) ? next.variantId : (next.sizes[0]?.variantId ?? ""),
        );
        if (!next.maker.handle) return;
        // The maker's follow state and their other pieces. The page works without it.
        void makerPage({ data: { handle: next.maker.handle, limit: 4 } })
          .then((page) => {
            if (live && !("moved" in page)) setShop(page);
          })
          .catch(() => undefined);
      })
      .catch((reason: unknown) => {
        if (!live) return;
        setPiece(null);
        setError(reason instanceof Error ? reason.message : "Missing piece.");
        // A printed tag links here with ?via=tag.
        setViaTag(new URLSearchParams(window.location.search).get("via") === "tag");
      });
    return () => {
      live = false;
    };
  }, [slug, viewerId, isPending, attempt]);

  function addToBag(pieceId: string, pick: string) {
    void flight.current(async () => {
      setAdding(true);
      setCartError("");
      try {
        await cartAdd({ data: { designId: pieceId, variantId: pick } });
        void navigate({ to: "/cart" });
      } catch (reason: unknown) {
        // The cart lives on your account. Sign in, then land back on this piece with the size picked.
        if (isUnauthorized(reason)) {
          window.sessionStorage.setItem(ADD_MARK, `${slug} ${pick}`);
          const next = `/rack/${slug}?size=${encodeURIComponent(pick)}&add=1`;
          void navigate({ to: "/login", search: { next } });
          return;
        }
        setCartError(reason instanceof Error ? reason.message : "Could not add it. Try again.");
      } finally {
        setAdding(false);
      }
    });
  }

  // Back from sign-in: add the size once, only if this tab tapped Add to cart for it. A shared
  // link with add=1, a refresh or Back only picks the size.
  const added = useRef(false);
  useEffect(() => {
    if (!piece || !user || search.add !== "1" || added.current) return;
    added.current = true;
    const tapped = window.sessionStorage.getItem(ADD_MARK) === `${slug} ${search.size}`;
    window.sessionStorage.removeItem(ADD_MARK);
    void navigate({
      to: "/rack/$slug",
      params: { slug },
      search: (prev: PieceSearch) => ({ ...prev, add: undefined }),
      replace: true,
    });
    if (tapped && piece.sizes.some((item) => item.variantId === search.size)) addToBag(piece.id, search.size ?? "");
  });

  const size = piece?.sizes.find((item) => item.variantId === variantId);
  const more = shop?.pieces.filter((item) => item.slug !== slug).slice(0, 3) ?? [];

  return (
    <StudioShell current="/rack">
      {error && /not on the rack/i.test(error) ? (
        <OffTheRack viaTag={viaTag} />
      ) : error ? (
        <div className="grid gap-4">
          <Note>{error}</Note>
          <p className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </Button>
            <Link to="/rack" className="chip">
              Back to the rack
            </Link>
          </p>
        </div>
      ) : null}
      {piece ? (
        <>
          <ScanStrip slug={piece.slug} handle={piece.maker.handle} />
          <div className="grid gap-6 md:grid-cols-2">
            <div className="min-w-0">
              {piece.mockupUrl ? (
                <img
                  src={piece.mockupUrl}
                  alt={piece.title}
                  decoding="async"
                  className="w-full border-2 border-ink object-contain"
                />
              ) : (
                <div className="aspect-[4/5] border-2 border-ink bg-surface" />
              )}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <CrownButton
                  designId={piece.id}
                  crowns={piece.crowns}
                  crowned={piece.crownedByMe}
                  handle={piece.maker.handle}
                  size="md"
                  className="items-start"
                  onChange={(next) =>
                    setPiece((current) =>
                      current
                        ? { ...current, crowns: next.crowns, crownedByMe: next.crowned }
                        : current,
                    )
                  }
                />
                <ClashBadge palette={piece.palette} size="md" />
              </div>
            </div>
            <div className="min-w-0">
              <p className="tag">{piece.productType}</p>
              <h1 className="mt-3 font-display text-4xl leading-none break-words">{piece.title}</h1>
              {piece.blurb ? <p className="mt-3 text-fg">{piece.blurb}</p> : null}
              {piece.tags.length > 0 ? (
                <ul aria-label="Tags" className="mt-3 flex flex-wrap gap-1.5">
                  {piece.tags.map((tag) => (
                    <li key={tag} className="border border-line px-2 py-0.5 text-xs text-muted">
                      #{tag}
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y-2 border-line py-2">
                <MakerLine maker={piece.maker} size="md" className="flex-1" />
                {shop ? (
                  <FollowButton
                    handle={piece.maker.handle}
                    following={shop.maker.followedByMe}
                    isMe={shop.maker.isMe}
                  />
                ) : (
                  // Holds the button's place until we know whether you follow them, or it is you.
                  <span aria-hidden="true" className="block min-h-11 w-24" />
                )}
              </div>
              <PieceOptions piece={piece} />
              <p className="mt-4 font-display text-3xl">
                {formatMoney(size?.retailCents ?? piece.retailCents)}
              </p>
              <div className="mt-4 flex items-baseline justify-between gap-3">
                <p className="text-sm text-muted">Size</p>
                <Link
                  to="/sizes"
                  hash={sizeGuideAnchor(piece.templateId)}
                  className="tap-pad tap-pad-up text-sm text-fg underline underline-offset-4"
                >
                  Size guide
                </Link>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {piece.sizes.map((item) => (
                  <button
                    key={item.variantId}
                    type="button"
                    aria-pressed={item.variantId === variantId}
                    onClick={() => setVariantId(item.variantId)}
                    className={`chip min-w-11 ${item.variantId === variantId ? "chip-on" : ""}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {piece.sizesMissing ? (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
                  <span>Other sizes didn't load. Try again in a minute.</span>
                  <button type="button" className="chip" onClick={() => setAttempt((count) => count + 1)}>
                    Try again
                  </button>
                </p>
              ) : null}
              {ai.showSignIn ? (
                <div className="mt-4">
                  <SignInCall>Sign in for an AI print note.</SignInCall>
                </div>
              ) : (
                <Button
                  variant="ghost"
                  className="mt-4 w-full"
                  disabled={adding || ai.blocked}
                  onClick={() => {
                    if (!piece || ai.blocked) return;
                    void flight.current(async () => {
                      try {
                        const result = await printNote({
                          data: { placement: piece.placement, product: piece.productName },
                        });
                        setAdvice(result.note);
                      } catch (reason) {
                        if (ai.refused(reason)) return;
                        setAdvice(localPrintNote(piece.placement, piece.productName));
                      }
                    });
                  }}
                >
                  Will this print?
                </Button>
              )}
              {advice ? <p className="mt-3 text-sm text-muted">{advice}</p> : null}
              <Button
                className="mt-6 w-full"
                size="lg"
                disabled={adding || !variantId}
                onClick={() => addToBag(piece.id, variantId)}
              >
                Add to cart
              </Button>
              {cartError ? (
                <p role="alert" className="mt-3 border-2 border-pipe p-3 text-sm">
                  {cartError}
                </p>
              ) : null}
              {!user && !isPending ? (
                <p className="mt-2 text-sm text-muted">
                  You'll sign in first. The cart stays on your account.
                </p>
              ) : null}
              <div className="mt-4 grid gap-4 empty:hidden">
                <RemixButton designId={piece.id} slug={piece.slug} />
                <MoneySplit
                  retailCents={size?.retailCents ?? piece.retailCents}
                  productType={piece.productType}
                  makingCents={size?.makingCents ?? null}
                  storeKind={piece.store.kind}
                  houseBps={piece.store.houseBps}
                  cardFee={cardFee ?? undefined}
                />
              </div>
            </div>
          </div>
          <div className="mt-8 grid gap-6 empty:hidden md:grid-cols-2">
            <FamilyTree slug={piece.slug} />
            <PieceTag
              slug={piece.slug}
              title={piece.title}
              makerHandle={piece.maker.handle || undefined}
            />
          </div>
          <div className="mt-10">
            <TryOn
              slug={piece.slug}
              title={piece.title}
              mockupUrl={piece.mockupUrl}
              productType={piece.productType}
              colorName={piece.colorName}
              placement={piece.placement}
            />
          </div>
          {more.length > 0 && piece.maker.handle ? (
            <section className="mt-10" aria-labelledby="more-from-maker">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                <h2 id="more-from-maker" className="font-display text-xl leading-none uppercase">
                  More from {piece.maker.name}
                </h2>
                <Link to="/m/$handle" params={{ handle: piece.maker.handle }} className="chip">
                  Their whole rack
                </Link>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {more.map((item) => (
                  <RackCard key={item.id} piece={item} showMaker={false} />
                ))}
              </div>
            </section>
          ) : null}
          <div className="mt-10 flex justify-end border-t border-line pt-3">
            <ReportLink kind="piece" slug={piece.slug} />
          </div>
        </>
      ) : null}
    </StudioShell>
  );
}

/** Where this piece's blank sits on the size guide. */
function sizeGuideAnchor(templateId: string): string | undefined {
  return (houseBlank(templateId) ?? houseBlankByPrintfulId(templateId))?.id;
}
