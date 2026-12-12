import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createSandboxProvider } from "@/lib/pod/sandbox";
import { useBlank } from "./use-blank";
import { useChatLink } from "./use-chat-link";
import { useDesign } from "./use-design";

/**
 * The single door an AI uses to change a piece: a list of ChatOps in, the piece changed,
 * as one undo step. Driven here with no chat window and no screen, against the sandbox catalog.
 */

vi.mock("@/lib/studio/api", () => {
  const sandbox = createSandboxProvider(new Map(), 2);
  return {
    listCatalog: async () => sandbox.listProducts({ offset: 0, limit: 24 }),
    getCatalogProduct: async ({ data }: { data: { productId: string } }) => sandbox.getProduct(data.productId),
  };
});
vi.mock("@/lib/studio/pieces-api", () => ({ allPieces: async () => ({ shelves: [], count: 0 }) }));

function useAgentStudio(onApplied: () => void) {
  const design = useDesign();
  const blank = useBlank({ designId: "", design, onNote: () => {} });
  const chat = useChatLink({ design, blank, onApplied });
  return { design, blank, chat };
}

describe("the AI's one door into the design", () => {
  it("moves the piece to another blank and colour, adds words on the back, and is one undo step", async () => {
    const applied = vi.fn();
    const { result } = renderHook(() => useAgentStudio(applied));
    await waitFor(() => expect(result.current.chat.ready).toBe(true));
    expect(result.current.chat.context()?.blank.name).toBe("Heavyweight Tee");
    const hoodie = result.current.chat.demoBlankId;
    expect(hoodie).toBeTruthy();

    let outcome: Awaited<ReturnType<typeof result.current.chat.applyDesignOps>> | undefined;
    await act(async () => {
      outcome = await result.current.chat.applyDesignOps([
        { op: "set_blank", blank: hoodie! },
        { op: "set_color", color: "white" },
        { op: "add_text", spot: "back", text: "CHEY", color: "#e0182d" },
        { op: "show_spot", spot: "back" },
        { op: "set_color", color: "nowhere-green" },
      ]);
    });

    expect(applied).toHaveBeenCalledOnce();
    expect(outcome!.skipped.some((line) => line.includes("doesn't come in nowhere-green"))).toBe(true);
    const now = result.current;
    expect(now.blank.product?.id).toBe(hoodie);
    expect(now.design.placement).toBe("back");
    expect(now.design.layers.map((layer) => (layer.type === "text" ? layer.text : layer.id))).toEqual(["CHEY"]);
    expect(now.design.spotLayers.front?.map((layer) => layer.id)).toEqual(["tagline"]);
    expect(now.chat.context()?.layers.back?.[0]).toMatchObject({ text: "CHEY" });

    await waitFor(() => expect(result.current.design.canUndo).toBe(true));
    act(() => result.current.design.undo());
    expect(result.current.design.placement).toBe("front");
    expect(result.current.design.layers.map((layer) => layer.id)).toEqual(["tagline"]);
  });

  it("refuses a blank the shop does not print on", async () => {
    const { result } = renderHook(() => useAgentStudio(() => {}));
    await waitFor(() => expect(result.current.chat.ready).toBe(true));
    let outcome: Awaited<ReturnType<typeof result.current.chat.applyDesignOps>> | undefined;
    await act(async () => {
      outcome = await result.current.chat.applyDesignOps([{ op: "set_blank", blank: "a ball gown" }]);
    });
    expect(outcome).toEqual({ changed: 0, skipped: ["That blank isn't one the shop prints on."] });
  });
});
