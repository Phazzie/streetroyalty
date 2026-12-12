import { useEffect, useState, type CSSProperties } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ShopWindow, ShutWindow } from "@/components/makers/shop-window";
import { FollowButton } from "@/components/rack/follow-button";
import { ReportLink } from "@/components/rack/report-link";
import { RackCard } from "@/components/rack/rack-card";
import { Note, StudioShell } from "@/components/studio/shell";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { makerPage } from "@/lib/social/api";
import { isPlainLook, lookVars } from "@/lib/stores/look";

export const Route = createFileRoute("/m/$handle")({ component: MakerPage });

type Shop = Exclude<Awaited<ReturnType<typeof makerPage>>, { moved: string }>;
type Piece = Shop["pieces"][number];

function MakerPage() {
  const { handle } = Route.useParams();
  const navigate = useNavigate();
  const { user, isPending } = useCurrentUserState();
  const [shop, setShop] = useState<Shop | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const viewerId = user?.id ?? "";

  useEffect(() => {
    if (isPending) return;
    let live = true;
    setMissing(false);
    setError("");
    void makerPage({ data: { handle } })
      .then((next) => {
        if (!live) return;
        // A handle its maker left: open their page under the handle they use now.
        if ("moved" in next) {
          void navigate({ to: "/m/$handle", params: { handle: next.moved }, replace: true });
          return;
        }
        setShop(next);
      })
      .catch((reason: unknown) => {
        if (!live) return;
        setShop(null);
        const message = reason instanceof Error ? reason.message : "";
        if (message === "No maker goes by that handle.") setMissing(true);
        else setError(message || "This page did not load.");
      });
    return () => {
      live = false;
    };
  }, [handle, viewerId, isPending, navigate]);

  const dressed = shop ? !isPlainLook(shop.look) : false;
  const leadIds = shop?.look.lead ?? [];
  const lead = leadIds.flatMap((id) => shop?.pieces.find((piece) => piece.id === id) ?? []);
  const rest = (shop?.pieces ?? []).filter((piece) => !leadIds.includes(piece.id));

  const card = (piece: Piece) => (
    <RackCard
      key={piece.id}
      piece={piece}
      showMaker={false}
      onCrown={(next) =>
        setShop((current) => {
          if (!current) return current;
          const before = current.pieces.find((item) => item.id === piece.id);
          const shift = before ? next.crowns - before.crowns : 0;
          return {
            ...current,
            maker: {
              ...current.maker,
              crowns: Math.max(0, current.maker.crowns + shift),
            },
            pieces: current.pieces.map((item) =>
              item.id === piece.id
                ? { ...item, crowns: next.crowns, crownedByMe: next.crowned }
                : item,
            ),
          };
        })
      }
    />
  );

  return (
    <StudioShell current="/rack">
      {error ? <Note>{error}</Note> : null}
      {missing ? (
        <ShutWindow handle={handle.replace(/^@+/, "").slice(0, 40)}>
          <Link to="/rack" className="chip chip-on">
            Back to the rack
          </Link>
        </ShutWindow>
      ) : null}
      {shop ? (
        <div
          className={dressed ? "store-page" : undefined}
          style={dressed ? (lookVars(shop.look) as CSSProperties) : undefined}
        >
          <ShopWindow
            maker={shop.maker}
            pieces={shop.pieces}
            look={shop.look}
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
                        current.maker.followers +
                          (next.following === was ? 0 : next.following ? 1 : -1),
                      );
                    return {
                      ...current,
                      maker: { ...current.maker, followedByMe: next.following, followers },
                    };
                  })
                }
              />
            }
          />
          {shop.maker.isMe ? (
            <p className="mt-4 flex flex-wrap gap-2">
              <Link to="/store" className="chip chip-on inline-flex min-h-11 items-center">
                Style your store
              </Link>
            </p>
          ) : null}
          {lead.length > 0 ? (
            <section className="mt-8" aria-labelledby="maker-lead">
              <h2 id="maker-lead" className="mb-3 font-display text-xl leading-none uppercase">
                In the window
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{lead.map(card)}</div>
            </section>
          ) : null}
          <section className="mt-8" aria-labelledby="maker-rack">
            <h2 id="maker-rack" className="mb-3 font-display text-xl leading-none uppercase">
              {lead.length > 0 ? "Everything else" : "On the rack"}
            </h2>
            {shop.pieces.length === 0 ? (
              <div className="empty-state">
                <p>
                  {shop.maker.isMe
                    ? "Your window is empty. Publish a piece from the studio and it hangs here."
                    : "Nothing in the window yet."}
                </p>
                {shop.maker.isMe ? (
                  <p className="mt-4">
                    <Link to="/studio" className="chip chip-on">
                      Open the studio
                    </Link>
                  </p>
                ) : null}
              </div>
            ) : rest.length === 0 ? (
              <p className="text-muted">Everything is in the window.</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {rest.map(card)}
              </div>
            )}
          </section>
          {shop.maker.isMe ? null : (
            <div className="mt-10 flex justify-end border-t border-line pt-3">
              <ReportLink kind="maker" handle={shop.maker.handle} />
            </div>
          )}
        </div>
      ) : null}
    </StudioShell>
  );
}
