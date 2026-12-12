import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { StudioShell } from "@/components/studio/shell";
import { SignInCall } from "@/components/ai/sign-in-call";
import { isUnauthorized } from "@/lib/ai/access";
import { formatMoney } from "@/lib/pod/money";
import { deletePiece, myCollections, myDesigns, unpublishPiece } from "@/lib/studio/api";
import type { CollectionRecord, DesignSummary } from "@/lib/studio/models";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/gallery")({
  head: () => ({ meta: [{ title: pageTitle("Saved pieces") }] }),
  component: GalleryPage,
});

function GalleryPage() {
  const [designs, setDesigns] = useState<DesignSummary[] | null>(null);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    void Promise.all([myDesigns(), myCollections()])
      .then(([pieces, racks]) => {
        setDesigns(pieces);
        setCollections(racks);
      })
      .catch((reason: unknown) => {
        if (isUnauthorized(reason)) {
          setSignedOut(true);
          return;
        }
        setError(reason instanceof Error ? reason.message : "Could not load your pieces.");
      });
  }, []);

  const groups = collections.length
    ? collections
    : [{ id: "", name: "Loose pieces", count: designs?.length ?? 0 }];

  function setStatus(id: string, status: DesignSummary["status"]) {
    setDesigns((current) =>
      (current ?? []).map((design) => (design.id === id ? { ...design, status } : design)),
    );
  }

  function deleted(id: string) {
    setDesigns((current) => (current ?? []).filter((design) => design.id !== id));
  }

  return (
    <StudioShell current="/gallery">
      <h1 className="font-display text-4xl leading-none">Saved pieces</h1>
      <p className="mt-2 mb-6 text-muted">Drafts only you can see, and what you put on the rack.</p>
      {signedOut ? (
        <div className="max-w-md">
          <SignInCall next="/gallery">Sign in to see the pieces you saved.</SignInCall>
        </div>
      ) : null}
      {error ? <p className="border-2 border-accent p-4">{error}</p> : null}
      {designs && designs.length === 0 ? (
        <p className="empty-state">Nothing saved yet. The studio is open.</p>
      ) : null}
      {groups.map((group) => {
        const pieces = (designs ?? []).filter((design) => (group.id ? design.collectionId === group.id : !design.collectionId));
        if (group.id && pieces.length === 0 && collections.length > 0) {
          return (
            <section key={group.id} className="mb-8">
              <h2 className="font-display text-xl">{group.name}</h2>
              <p className="text-sm text-muted">Empty collection.</p>
            </section>
          );
        }
        if (pieces.length === 0) return null;
        return (
          <section key={group.id || "loose"} className="mb-8">
            <h2 className="mb-3 font-display text-xl">{group.name}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {pieces.map((design) => (
                <PieceCard key={design.id} design={design} onStatus={setStatus} onDeleted={deleted} />
              ))}
            </div>
          </section>
        );
      })}
    </StudioShell>
  );
}

/** One saved piece: its picture and title open the studio; below, one action, asked once. */
function PieceCard({
  design,
  onStatus,
  onDeleted,
}: {
  design: DesignSummary;
  onStatus: (id: string, status: DesignSummary["status"]) => void;
  onDeleted: (id: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const onRack = design.status === "published";

  function confirm() {
    if (busy) return;
    setBusy(true);
    setSaid("");
    const call = onRack
      ? unpublishPiece({ data: { designId: design.id } }).then(() => onStatus(design.id, "draft"))
      : deletePiece({ data: { designId: design.id } }).then(() => onDeleted(design.id));
    void call
      .then(() => setAsking(false))
      .catch((reason: unknown) => {
        setAsking(false);
        const message = reason instanceof Error ? reason.message : "That didn't go through. Try again.";
        // Put back up in another tab: show the button that fits.
        if (/take it off the rack first/i.test(message)) onStatus(design.id, "published");
        setSaid(message);
      })
      .finally(() => setBusy(false));
  }

  return (
    <article className="flex flex-col border-2 border-ink bg-surface p-2">
      <Link to="/studio" search={{ design: design.id }} className="studio-card block">
        {design.mockupUrl ? (
          <img src={design.mockupUrl} alt="" loading="lazy" decoding="async" className="aspect-square w-full object-cover" />
        ) : (
          <div
            data-testid="colour-square"
            className="flex aspect-square w-full items-end p-2 font-display text-[0.65rem] tracking-[0.16em] text-fg uppercase"
            style={{ backgroundColor: design.colorHex || undefined }}
          >
            <span className="bg-surface px-1.5 py-0.5">{design.productName}</span>
          </div>
        )}
        <p className="mt-2 font-display text-sm uppercase">{design.title}</p>
      </Link>
      <p className="text-sm text-muted">
        <span>{onRack ? "On the rack" : "Draft"}</span> · {formatMoney(design.retailCents)}
      </p>
      {onRack ? (
        <Link to="/rack/$slug" params={{ slug: design.slug }} className="mt-1 self-start text-sm text-fg underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
          See it on the rack
        </Link>
      ) : null}
      <div className="mt-auto pt-3">
        {asking ? (
          <div className="grid gap-2">
            <p className="text-sm">
              {onRack
                ? "Off the rack? It goes back to your drafts. Orders already placed still print."
                : "Delete this draft for good?"}
            </p>
            <Button className="h-auto min-h-11 w-full py-2 text-sm" disabled={busy} onClick={confirm}>
              {onRack ? "Take it down" : "Delete"}
            </Button>
            <Button variant="ghost" className="h-auto min-h-11 w-full py-2 text-sm" disabled={busy} onClick={() => setAsking(false)}>
              {onRack ? "Keep it up" : "Keep it"}
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            className="h-auto min-h-11 w-full py-2 text-sm"
            aria-label={onRack ? `Take it off the rack: ${design.title}` : `Delete draft: ${design.title}`}
            onClick={() => {
              setSaid("");
              setAsking(true);
            }}
          >
            {onRack ? "Take it off the rack" : "Delete draft"}
          </Button>
        )}
        {said ? (
          <p role="status" className="mt-2 border-2 border-ink bg-bg px-2 py-1.5 text-sm">
            {said}
          </p>
        ) : null}
      </div>
    </article>
  );
}
