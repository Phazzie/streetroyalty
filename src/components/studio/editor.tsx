import { useAiPrompt } from "@/components/ai/use-paid-ai";
import { DesignChat } from "@/components/studio/design-chat";
import { LandedBar } from "@/components/studio/landed-bar";
import { MyColoursProvider } from "@/components/studio/my-colours";
import { SaveBar } from "@/components/studio/save-bar";
import { LayersPanel } from "@/components/studio/studio-layers";
import {
  BlanksPanel,
  KeepPanel,
  PiecePanel,
  PrintCheckPanel,
} from "@/components/studio/studio-panels";
import { StagePanel } from "@/components/studio/studio-stage";
import { useStartLanding } from "@/components/studio/use-start-landing";
import { useStudio } from "@/components/studio/use-studio";
import type { StudioStart } from "@/lib/studio/ideas";
import "@/components/studio/studio-fonts.css";

/**
 * The desktop studio. All of its state and actions live in useStudio; this file only
 * lays the panels out. On a phone the same panels stack, in the order the classes set.
 */
export function Editor({
  designId,
  pieceId = "",
  start = null,
  onBack,
}: {
  designId: string;
  pieceId?: string;
  /** A look picked on the start screen, put on the fresh piece once its blank opens. */
  start?: StudioStart | null;
  /** Back to the start screen's looks. */
  onBack?: () => void;
}) {
  const ai = useAiPrompt();
  const studio = useStudio(designId, pieceId);
  useStartLanding(studio, start);
  const { product } = studio.blank;
  const { arm } = studio.design;
  const { chat } = studio;

  const panels = (
    <div
      className="flex min-w-0 flex-col gap-4 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)_22rem] lg:items-start"
      onPointerDownCapture={arm}
      onKeyDownCapture={arm}
    >
      {start ? <LandedBar studio={studio} start={start} onBack={onBack ?? (() => {})} /> : null}

      {ai.signedOut ? (
        <p className="order-7 border-2 border-line bg-surface px-3 py-2 text-sm text-muted lg:order-none lg:col-span-3">
          Design as much as you like signed out. Sign in when you want to save it, see it worn, make
          AI art or buy it.
        </p>
      ) : null}

      <div className="contents lg:flex lg:flex-col lg:gap-4">
        <div className="order-4 lg:order-none">
          <BlanksPanel studio={studio} />
        </div>
        <div className="order-3 lg:order-none">
          <PiecePanel studio={studio} />
        </div>
      </div>

      <div className="contents lg:block">
        <StagePanel studio={studio} />
      </div>

      <div className="contents lg:flex lg:flex-col lg:gap-4">
        {product ? (
          <div className="order-2 lg:order-none">
            <DesignChat
              ready={chat.ready}
              context={chat.context}
              local={chat.local}
              run={chat.applyDesignOps}
              drawArt={chat.drawArt}
              cheyBlankId={chat.demoBlankId}
              kit={studio.kit}
            />
          </div>
        ) : null}
        <div className="order-2 lg:order-none">
          <LayersPanel studio={studio} ai={ai} />
        </div>

        <div className="order-5 lg:order-none">
          <PrintCheckPanel studio={studio} />
        </div>

        <div className="order-6 lg:order-none">
          <KeepPanel studio={studio} />
        </div>
      </div>

      <SaveBar studio={studio} landed={Boolean(start)} />
    </div>
  );
  // The brand's colours reach every picker, with one All colours switch for the piece.
  return (
    <MyColoursProvider colours={studio.colours} designId={studio.keep.savedId}>
      {panels}
    </MyColoursProvider>
  );
}
