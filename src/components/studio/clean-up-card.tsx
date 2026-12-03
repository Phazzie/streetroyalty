import { useRef, useState } from "react";
import type { useAiPrompt } from "@/components/ai/use-paid-ai";
import { SignInCall } from "@/components/ai/sign-in-call";
import { copy } from "@/lib/copy";
import { naturalSize } from "@/lib/gfx/canvas";
import { cleanUpLayer } from "@/lib/studio/clean-up";
import { costLabel, type CleanPath, type CleanStep } from "@/lib/studio/cleanup-rules";
import { studioErrorText } from "@/lib/studio/notes";
import { createSingleFlight } from "@/lib/ui/single-flight";

/** Pixels an inch the printer wants for a sharp print. */
const PRINT_DPI = 150;

const STEP_WORDS: Record<CleanStep, string> = {
  removeBackground: "Cutting the backdrop",
  vectorize: "Tracing clean lines",
  crispUpscale: "Sharpening and enlarging",
};

const PATH_TAG: Record<CleanPath, string> = {
  flat: "Flat logo",
  drawing: "Drawing",
  photo: "Photo",
  keep: "Already clean",
};

type Done = {
  before: string;
  after: string;
  say: string;
  famous: string;
  path: CleanPath;
  steps: CleanStep[];
  /** Whether the layer was changed, which a crop alone does too. */
  changed: boolean;
  microUsd: number;
  inchesBefore: number;
  inchesAfter: number;
};

const inches = (px: number) => Math.round((px / PRINT_DPI) * 10) / 10;

/**
 * One button that makes an uploaded logo or photo print-ready. Claude looks first and
 * says what it sees; the paid steps follow. Shows before and after, what was done, what
 * it cost and how wide it now prints sharp, with a way back.
 */
export function CleanUpCard({
  src,
  original,
  ai,
  onClean,
  onRestore,
  onNote,
}: {
  src: string;
  original: string;
  ai: ReturnType<typeof useAiPrompt>;
  onClean: (src: string) => void;
  onRestore: (src: string) => void;
  onNote: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState("Looking at it");
  const [done, setDone] = useState<Done | null>(null);
  const flight = useRef(createSingleFlight());

  function run() {
    if (ai.blocked) return;
    void flight.current(async () => {
      setBusy(true);
      setWorking("Looking at it");
      onNote("");
      try {
        const before = await naturalSize(original);
        const result = await cleanUpLayer(original, setWorking);
        if (!result.ok) {
          onNote(result.message);
          return;
        }
        // A crop with nothing paid after it still changes the picture.
        if (result.src !== original) onClean(result.src);
        setDone({
          before: src,
          after: result.src,
          say: result.plan.say,
          famous: result.plan.famous,
          path: result.plan.path,
          steps: result.steps,
          changed: result.src !== original,
          microUsd: result.microUsd,
          inchesBefore: inches(Math.max(before.width, before.height)),
          inchesAfter: inches(Math.max(result.width, result.height)),
        });
      } catch (reason: unknown) {
        if (ai.refused(reason)) onNote(copy.signInToDraw);
        else onNote(studioErrorText(reason));
      } finally {
        setBusy(false);
      }
    });
  }

  return (
    <section className="clean-card flex flex-col gap-3 border-2 border-ink bg-surface p-3" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-display text-xs tracking-wide uppercase">Make it print-ready</p>
          <p className="mt-1 text-sm text-muted">
            Cuts the backdrop, sharpens blurry logos into clean lines, enlarges photos.
          </p>
        </div>
      </div>

      {done ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            <figure className="flex flex-col gap-1">
              <div className="clean-checker aspect-square overflow-hidden border-2 border-line">
                <img src={done.before} alt="Before clean-up" className="h-full w-full object-contain" />
              </div>
              <figcaption className="text-xs text-subtle">Before · sharp to {done.inchesBefore}"</figcaption>
            </figure>
            <figure className="flex flex-col gap-1">
              <div className="clean-checker aspect-square overflow-hidden border-2 border-accent">
                <img src={done.after} alt="After clean-up" className="clean-reveal h-full w-full object-contain" />
              </div>
              <figcaption className="text-xs text-fg">
                After · sharp to {Math.min(done.inchesAfter, 99)}"
              </figcaption>
            </figure>
          </div>
          <p className="text-sm">
            <span className="mr-1.5 inline-block border border-ink bg-accent px-1.5 py-0.5 font-display text-[0.62rem] tracking-widest text-accent-fg uppercase">
              {done.path === "keep" && done.changed ? "Trimmed" : PATH_TAG[done.path]}
            </span>
            {done.say}
          </p>
          {done.steps.length > 0 ? (
            <p className="text-xs text-subtle">
              {done.steps.map((step) => STEP_WORDS[step]).join(" → ")} · {costLabel(done.microUsd)}
            </p>
          ) : done.changed ? (
            <p className="text-xs text-subtle">Trimmed the edges · free</p>
          ) : null}
          {done.famous ? (
            <p className="border-2 border-amber p-2 text-sm">
              This looks like {done.famous}'s mark. You can only sell it if it's yours or you have permission.
            </p>
          ) : null}
          <div className="flex gap-2">
            {done.changed ? (
              <button
                type="button"
                className="chip"
                onClick={() => {
                  onRestore(done.before);
                  setDone(null);
                  onNote("Back to the picture as it was.");
                }}
              >
                Undo clean-up
              </button>
            ) : null}
            <button type="button" className="chip" onClick={() => setDone(null)}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <>
          {ai.showSignIn ? <SignInCall /> : null}
          <button
            type="button"
            onClick={run}
            disabled={busy || ai.blocked}
            className="clean-button relative h-12 overflow-hidden border-2 border-ink bg-accent px-4 font-display tracking-wide text-accent-fg uppercase disabled:opacity-60"
          >
            <span className="relative z-10">{busy ? `${working}…` : ai.signedOut ? "Clean it up (sign in)" : "Clean it up"}</span>
            {busy ? <span aria-hidden="true" className="clean-sweep absolute inset-0" /> : null}
          </button>
        </>
      )}
    </section>
  );
}

