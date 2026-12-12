import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Editor } from "@/components/studio/editor";
import { StudioShell } from "@/components/studio/shell";
import { StartScreen } from "@/components/studio/start-screen";
import type { StudioStart } from "@/lib/studio/ideas";
import { takePendingLook } from "@/lib/studio/pending-look";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/studio")({
  head: () => ({
    meta: [
      { title: pageTitle("Studio") },
      {
        name: "description",
        content:
          "Pick a blank, place your art and type, and see a mockup before it goes on the rack.",
      },
    ],
  }),
  validateSearch: (
    search: Record<string, unknown>,
  ): { design?: string; piece?: string; open?: "editor" } => {
    const design = typeof search.design === "string" ? search.design : "";
    const raw =
      typeof search.piece === "string" || typeof search.piece === "number"
        ? String(search.piece)
        : "";
    // A Printful catalog id, or a house piece's own id.
    const piece = /^[a-z0-9-]{1,40}$/i.test(raw) ? raw : "";
    // Past the start screen, straight to the full studio on the house piece.
    const open = search.open === "editor" ? ("editor" as const) : undefined;
    return {
      ...(design ? { design } : {}),
      ...(piece ? { piece } : {}),
      ...(open ? { open } : {}),
    };
  },
  component: StudioPage,
});

function StudioPage() {
  const { design, piece, open } = Route.useSearch();
  const navigate = useNavigate({ from: "/studio" });
  // The look picked on the start screen. It only applies while the studio is open on its piece.
  const [start, setStart] = useState<StudioStart | null>(null);
  const landing = start && start.card.piece.id === piece ? start : null;

  // Back from signing in to publish: the look picked before, on its piece.
  useEffect(() => {
    if (design || !piece) return;
    const kept = takePendingLook(piece);
    if (kept) setStart(kept);
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!design && !piece && !open) {
    return (
      <StudioShell current="/studio">
        <StartScreen
          onPick={(next) => {
            setStart(next);
            void navigate({ search: { piece: next.card.piece.id } });
          }}
          onSkip={() => void navigate({ search: { open: "editor" } })}
        />
      </StudioShell>
    );
  }

  return (
    <StudioShell current="/studio">
      {/* On a phone the heading is one short line, so the piece is on screen straight away. */}
      <div className={landing ? "sr-only" : "mb-3 sm:mb-5"}>
        <div className="max-sm:hidden">
          <p className="tag">Design studio</p>
        </div>
        <h1 className="font-display text-2xl leading-none tracking-tight sm:mt-3 sm:text-5xl">
          Build the piece. Then print it.
        </h1>
        <p className="mt-3 max-w-xl text-muted max-sm:hidden">
          Pick a real blank and put art on every spot it prints. Curve the type, check the print,
          and save it before it hits the rack.
        </p>
      </div>
      <Editor
        key={landing?.card.id ?? "studio"}
        designId={design ?? ""}
        pieceId={piece ?? ""}
        start={landing}
        onBack={() => void navigate({ search: {} })}
      />
    </StudioShell>
  );
}
