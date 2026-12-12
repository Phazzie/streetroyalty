import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, notFound, redirect, useNavigate } from "@tanstack/react-router";
import { drawnFront, StoreFront } from "@/components/makers/fronts/store-front";
import { ShutWindow } from "@/components/makers/shop-window";
import { FollowButton } from "@/components/rack/follow-button";
import { LoadMore } from "@/components/rack/load-more";
import { ReportLink } from "@/components/rack/report-link";
import { SiteShell } from "@/components/site/shell";
import { Note, StudioShell } from "@/components/studio/shell";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { makerPage } from "@/lib/social/api";
import { pageTitle } from "@/lib/brand/platform";
import { makerHead, makerMeta } from "@/lib/site/heads";
import { appendNew } from "@/lib/social/paging";

export const Route = createFileRoute("/m/$handle")({
  component: MakerPage,
  notFoundComponent: MakerNotFound,
  // The maker's name for the tab and link previews. A handle nobody has is a 404, and a held
  // old handle moves for good (301) to the one its maker uses now. When the read itself
  // fails, the page still opens and the browser fetch says why.
  loader: async ({ params, location }) => {
    const head = await makerHead({ data: { handle: params.handle } }).catch(() => undefined);
    if (head === null) throw notFound();
    if (head && "moved" in head) {
      // Kept five minutes, not forever: the maker can take the old handle back, or the hold
      // runs out and someone else takes it. The query string goes along.
      throw redirect({
        to: "/m/$handle",
        params: { handle: head.moved },
        search: location.search,
        statusCode: 301,
        headers: { "cache-control": "public, max-age=300" },
      });
    }
    return { head: head ?? null };
  },
  head: ({ loaderData }) => ({
    meta: loaderData?.head
      ? makerMeta(loaderData.head)
      : loaderData
        ? []
        : [{ title: pageTitle("Nobody trades here") }],
  }),
});

function NobodyHere({ handle }: { handle: string }) {
  return (
    <ShutWindow handle={handle.replace(/^@+/, "").slice(0, 40)}>
      <Link to="/rack" className="chip chip-on">
        Back to the rack
      </Link>
    </ShutWindow>
  );
}

/** The server found nobody by that handle: today's words, answered as a 404. */
function MakerNotFound() {
  const { handle } = Route.useParams();
  return (
    <StudioShell current="/rack">
      <NobodyHere handle={handle} />
    </StudioShell>
  );
}

type Shop = Exclude<Awaited<ReturnType<typeof makerPage>>, { moved: string }>;

function MakerPage() {
  const { handle } = Route.useParams();
  const navigate = useNavigate();
  const { user, isPending } = useCurrentUserState();
  const [shop, setShop] = useState<Shop | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  // Bumped on every fresh load, so a page that lands after the handle changed is dropped.
  const loadRun = useRef(0);
  // The handle the shop showing was loaded for. Another maker's shop (and its cursor) never
  // stays up under this handle.
  const loadedFor = useRef<string | null>(null);
  const viewerId = user?.id ?? "";

  useEffect(() => {
    if (isPending) return;
    let live = true;
    const run = ++loadRun.current;
    // A new maker: take the last one's page (and its Load more) away while this one loads.
    // The same maker reloading for a new viewer keeps its page up.
    if (loadedFor.current !== handle) {
      loadedFor.current = null;
      setShop(null);
    }
    setMissing(false);
    setError("");
    setLoadingMore(false);
    setMoreError("");
    void makerPage({ data: { handle } })
      .then((next) => {
        if (!live || run !== loadRun.current) return;
        // A handle its maker left: open their page under the handle they use now.
        if ("moved" in next) {
          void navigate({ to: "/m/$handle", params: { handle: next.moved }, replace: true });
          return;
        }
        loadedFor.current = handle;
        setShop(next);
      })
      .catch((reason: unknown) => {
        if (!live) return;
        loadedFor.current = null;
        setShop(null);
        const message = reason instanceof Error ? reason.message : "";
        if (message === "No maker goes by that handle.") setMissing(true);
        else setError(message || "This page did not load.");
      });
    return () => {
      live = false;
    };
  }, [handle, viewerId, isPending, navigate]);

  // The next 48, on the end. The maker, their look and face stay as the first page had them.
  const loadMore = async () => {
    if (!shop?.more || !shop.next || loadingMore || loadedFor.current !== handle) return;
    const run = loadRun.current;
    setLoadingMore(true);
    setMoreError("");
    try {
      const page = await makerPage({ data: { handle, after: shop.next } });
      if (run !== loadRun.current) return;
      if ("moved" in page) throw new Error("moved");
      setShop((current) =>
        current
          ? {
              ...current,
              pieces: appendNew(current.pieces, page.pieces),
              more: page.more,
              next: page.next,
            }
          : current,
      );
    } catch {
      if (run === loadRun.current) setMoreError("More pieces did not load. Try again.");
    } finally {
      if (run === loadRun.current) setLoadingMore(false);
    }
  };

  const crown = (pieceId: string, next: { crowned: boolean; crowns: number }) =>
    setShop((current) => {
      if (!current) return current;
      const before = current.pieces.find((item) => item.id === pieceId);
      const shift = before ? next.crowns - before.crowns : 0;
      return {
        ...current,
        maker: { ...current.maker, crowns: Math.max(0, current.maker.crowns + shift) },
        pieces: current.pieces.map((item) =>
          item.id === pieceId ? { ...item, crowns: next.crowns, crownedByMe: next.crowned } : item,
        ),
      };
    });

  const front = shop ? (
    <StoreFront
      face={shop.face}
      look={shop.look}
      maker={shop.maker}
      pieces={shop.pieces}
      onCrown={crown}
      action={
        <FollowButton
          handle={shop.maker.handle}
          following={shop.maker.followedByMe}
          isMe={shop.maker.isMe}
          onChange={(next) =>
            setShop((current) => {
              if (!current) return current;
              const was = current.maker.followedByMe;
              const followers =
                next.followers ??
                Math.max(
                  0,
                  current.maker.followers + (next.following === was ? 0 : next.following ? 1 : -1),
                );
              return {
                ...current,
                maker: { ...current.maker, followedByMe: next.following, followers },
              };
            })
          }
        />
      }
      ownerLink={
        shop.maker.isMe ? (
          <Link to="/store" className="chip chip-on inline-flex min-h-11 items-center">
            Style your store
          </Link>
        ) : undefined
      }
      footer={shop.maker.isMe ? undefined : <ReportLink kind="maker" handle={shop.maker.handle} />}
      more={
        shop.more && shop.next ? (
          <LoadMore
            tone={drawnFront(shop.face.front) === "corner" ? "app" : "poster"}
            shown={shop.pieces.length}
            total={shop.maker.pieces}
            loading={loadingMore}
            error={moreError}
            onMore={() => void loadMore()}
          />
        ) : undefined
      }
    />
  ) : null;

  // A poster front bleeds to the page's edges, so it stands in the site's open shell. The
  // corner store, a missing handle and a failed load keep the studio's boxed one.
  if (!error && !missing && (!shop || drawnFront(shop.face.front) !== "corner")) {
    return <SiteShell>{front}</SiteShell>;
  }

  return (
    <StudioShell current="/rack">
      {error ? <Note>{error}</Note> : null}
      {missing ? <NobodyHere handle={handle} /> : null}
      {front}
    </StudioShell>
  );
}
