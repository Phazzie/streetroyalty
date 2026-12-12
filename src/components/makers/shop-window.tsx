import type { CSSProperties, ReactNode } from "react";
import { awningColors } from "@/components/makers/awning";
import { MakerCrown } from "@/components/makers/maker-crown";
import type { MakerProfile, RackPiece } from "@/lib/social/types";
import { DEFAULT_LOOK, GROUNDS, isPlainLook, lookVars, type StoreLook } from "@/lib/stores/look";

const STYLE = `
.mkw-awning { position: relative; z-index: 1; height: 3.25rem; border: 2px solid var(--color-ink); transform-origin: 50% 0; animation: mkw-unroll 700ms cubic-bezier(0.22, 1, 0.36, 1) both; }
.mkw-fringe { position: relative; z-index: 1; height: 16px; margin: 0 2px -16px; transform-origin: 50% 0; -webkit-mask: radial-gradient(circle 15px at 50% 0, #000 96%, transparent) 0 0 / 28px 16px repeat-x; mask: radial-gradient(circle 15px at 50% 0, #000 96%, transparent) 0 0 / 28px 16px repeat-x; animation: mkw-unroll 700ms 120ms cubic-bezier(0.22, 1, 0.36, 1) both, mkw-sway 5.5s 900ms ease-in-out infinite; }
.mkw-sign { animation: mkw-rise 600ms 160ms cubic-bezier(0.22, 1, 0.36, 1) both; }
.mkw-shutter { background: repeating-linear-gradient(180deg, var(--color-surface) 0 14px, var(--color-line) 14px 16px); }
@keyframes mkw-unroll { from { transform: scaleY(0); } to { transform: scaleY(1); } }
@keyframes mkw-sway { 0%, 100% { transform: skewX(0deg); } 30% { transform: skewX(5deg); } 65% { transform: skewX(-4deg); } }
@keyframes mkw-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  .mkw-awning, .mkw-fringe, .mkw-sign { animation: none; }
}
.store-dressed .mkw-awning { border-color: var(--store-accent); }
.store-dressed .mkw-sign { background: var(--store-ground); color: var(--store-ink); border-color: var(--store-accent); }
.store-dressed .mkw-name { font-family: var(--store-font); color: var(--store-ink); }
.store-dressed .mkw-banner { color: var(--store-accent); font-family: var(--store-font); }
.store-dressed .mkw-muted { color: color-mix(in srgb, var(--store-ink) 72%, var(--store-ground)); }
.store-dressed .mkw-count { background: transparent; border-color: var(--store-accent); color: var(--store-ink); }
.store-dressed .mkw-count dt { color: color-mix(in srgb, var(--store-ink) 72%, var(--store-ground)); }
.store-dressed .mkw-bio { border-color: var(--store-accent); }
.mkw-logo { width: 64px; height: 64px; object-fit: contain; flex: none; }
.store-page { background: var(--store-ground); color: var(--store-ink); padding: 0 0.75rem 1.5rem; margin: 0 -0.75rem; }
.store-page h2 { font-family: var(--store-font); color: var(--store-accent); }
.store-page .empty-state, .store-page .text-muted { color: color-mix(in srgb, var(--store-ink) 72%, var(--store-ground)); }
`;

const STRIPE = 28;

function stripes(colors: string[]): string {
  const stops = colors.map(
    (color, index) => `${color} ${index * STRIPE}px ${(index + 1) * STRIPE}px`,
  );
  return `repeating-linear-gradient(90deg, ${stops.join(", ")})`;
}

function since(joinedAt: string): string {
  const date = new Date(joinedAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function Count({ value, label }: { value: number; label: string }) {
  return (
    <div className="mkw-count min-w-0 border-2 border-ink bg-surface px-2 py-3 text-center">
      <dd className="font-display text-3xl leading-none tabular-nums">{value}</dd>
      <dt className="mt-1 truncate text-xs tracking-wide text-muted uppercase">{label}</dt>
    </div>
  );
}

/**
 * The top of a maker's page, dressed as their shop front. The awning is striped in
 * the colours of their own pieces, so no two fronts match.
 */
function awningBand(look: StoreLook, pieces: RackPiece[], handle: string): string {
  if (look.awning === "accent") return stripes([look.accent, GROUNDS[look.ground].hex]);
  if (look.awning === "plain") return look.accent;
  return stripes(awningColors(pieces, handle));
}

/**
 * The top of a maker's page, dressed as their shop front. The awning is striped in
 * the colours of their own pieces, so no two fronts match. A store that picked a look
 * dresses the front in it: ground, accent, type, awning, a banner line and a logo.
 */
export function ShopWindow({
  maker,
  pieces,
  action,
  look = DEFAULT_LOOK,
}: {
  maker: MakerProfile;
  pieces: RackPiece[];
  action: ReactNode;
  look?: StoreLook;
}) {
  const dressed = !isPlainLook(look);
  const band = dressed
    ? awningBand(look, pieces, maker.handle)
    : stripes(awningColors(pieces, maker.handle));
  const opened = since(maker.joinedAt);
  return (
    <header
      className={dressed ? "store-dressed" : undefined}
      style={dressed ? (lookVars(look) as CSSProperties) : undefined}
    >
      <style>{STYLE}</style>
      <div aria-hidden="true">
        <div className="mkw-awning" style={{ background: band }} />
        <div className="mkw-fringe" style={{ background: band }} />
      </div>
      <div className="mkw-sign paper mx-2 border-2 border-t-0 border-ink px-4 pt-9 pb-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            {dressed && look.logo ? (
              <img src={look.logo} alt="" className="mkw-logo" width={64} height={64} />
            ) : (
              <MakerCrown handle={maker.handle} size={64} />
            )}
            <div className="min-w-0">
              <p className="font-display text-sm break-all">@{maker.handle}</p>
              {opened ? (
                <p className="mkw-muted text-sm text-muted">On the rack since {opened}</p>
              ) : null}
            </div>
          </div>
          {action}
        </div>
        <h1 className="mkw-name display mt-5 text-[clamp(2.75rem,12vw,6rem)] break-words">
          {maker.name}
        </h1>
        {dressed && look.banner ? (
          <p className="mkw-banner mt-2 text-[clamp(1.15rem,3.6vw,1.6rem)] leading-tight break-words">
            {look.banner}
          </p>
        ) : null}
        {maker.bio ? (
          <p className="mkw-bio mt-4 max-w-2xl border-l-4 border-ink pl-3 text-lg break-words">
            {maker.bio}
          </p>
        ) : maker.isMe ? (
          <p className="mkw-muted mt-4 max-w-2xl text-muted">
            No bio yet. Say what you make in a line or two.
          </p>
        ) : null}
        <dl className="mt-6 grid grid-cols-3 gap-2 sm:max-w-md">
          <Count value={maker.pieces} label={maker.pieces === 1 ? "Piece" : "Pieces"} />
          <Count value={maker.followers} label={maker.followers === 1 ? "Follower" : "Followers"} />
          <Count value={maker.crowns} label={maker.crowns === 1 ? "Cosign" : "Cosigns"} />
        </dl>
      </div>
    </header>
  );
}

/** Nobody has this handle. A shop front with the shutter down. */
export function ShutWindow({ handle, children }: { handle: string; children: ReactNode }) {
  return (
    <div>
      <style>{STYLE}</style>
      <div className="mkw-shutter border-2 border-ink px-4 py-16 text-center sm:py-24">
        <div className="mx-auto inline-block max-w-full border-2 border-ink bg-bg px-5 py-6">
          <h1 className="display text-[clamp(2.25rem,10vw,4.5rem)] break-words">
            Nobody trades here
          </h1>
          <p className="mt-3 break-all text-muted">No maker goes by @{handle}.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>
        </div>
      </div>
    </div>
  );
}
