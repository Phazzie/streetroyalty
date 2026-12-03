import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogProduct, CatalogVariant } from "@/lib/pod/types";
import { SETTLE_MS } from "@/lib/studio/history";

/**
 * Undo covers the blank too: a piece, colour or size change is a step, the same as an
 * edit to the art, and undo puts the piece back on the blank it was on.
 */

function variant(productId: string, id: string, color: string, size: string): CatalogVariant {
  return {
    id,
    productId,
    name: `${color} ${size}`,
    size,
    color,
    colorHex: color === "Black" ? "#0c0c0c" : "#ffffff",
    wholesaleCents: 1200,
    retailCents: 3500,
    currency: "USD",
    printAreas: [{ placement: "front", widthIn: 12, heightIn: 16, dpi: 150 }],
    inStock: true,
  };
}

function blank(id: string, name: string, spots: string[]): CatalogProduct {
  return {
    id,
    name,
    type: "T-shirt",
    description: "",
    discontinued: false,
    techniques: [],
    placements: spots.map((placement) => ({ placement, technique: "dtg", title: placement })),
    colors: [
      { name: "Black", hex: "#0c0c0c" },
      { name: "White", hex: "#ffffff" },
    ],
    sizes: ["M", "L"],
    variants: [
      variant(id, `${id}-bk-m`, "Black", "M"),
      variant(id, `${id}-bk-l`, "Black", "L"),
      variant(id, `${id}-wh-m`, "White", "M"),
    ],
  };
}

const TEE = blank("tee", "Tee", ["front", "back"]);
const HOODIE = blank("hoodie", "Hoodie", ["front"]);
const ALL_OVER = { ...blank("aop", "All-over hoodie", ["front"]), construction: "aop" as const, aopTemplateId: "aop-hoodie" };
const DETAILS: Record<string, CatalogProduct> = { tee: TEE, hoodie: HOODIE, aop: ALL_OVER };

const api = vi.hoisted(() => ({
  listCatalog: vi.fn(),
  getCatalogProduct: vi.fn(),
}));
vi.mock("@/lib/studio/api", () => api);

const { useDesign } = await import("./use-design");
const { useBlank } = await import("./use-blank");
const { useLayerActions } = await import("./use-layer-actions");

const AREA = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };

function useBlankStudio() {
  const design = useDesign();
  const blankState = useBlank({ designId: "", design, onNote: () => undefined });
  const actions = useLayerActions({
    design,
    area: AREA,
    factsFor: () => undefined,
    onNote: () => undefined,
    hasSpot: (spot) => blankState.product?.placements.some((item) => item.placement === spot) ?? false,
  });
  return { design, blank: blankState, actions };
}

const starterInk = (layers: { id: string; type: string; color?: string }[]) =>
  layers.find((layer) => layer.id === "tagline")?.color?.toLowerCase();

async function settle() {
  await act(async () => {
    vi.advanceTimersByTime(SETTLE_MS + 10);
  });
}

describe("undo and the blank", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
    api.listCatalog.mockResolvedValue({ products: [TEE, HOODIE], total: 2, offset: 0, limit: 24 });
    api.getCatalogProduct.mockImplementation(async ({ data }: { data: { productId: string } }) => DETAILS[data.productId] ?? TEE);
  });
  afterEach(() => vi.useRealTimers());

  it("takes back a colour change, then a size change, and redoes them", async () => {
    const { result } = renderHook(useBlankStudio);
    await waitFor(() => expect(result.current.blank.variant?.id).toBe("tee-bk-m"));
    // Loading the first blank is not an edit.
    expect(result.current.design.canUndo).toBe(false);

    act(() => {
      result.current.design.arm();
      result.current.blank.setVariantId("tee-wh-m");
    });
    await settle();
    act(() => result.current.blank.setVariantId("tee-bk-l"));
    await settle();
    expect(result.current.blank.variant?.id).toBe("tee-bk-l");

    act(() => result.current.design.undo());
    expect(result.current.blank.variant?.id).toBe("tee-wh-m");
    act(() => result.current.design.undo());
    expect(result.current.blank.variant?.color).toBe("Black");
    expect(result.current.blank.variant?.size).toBe("M");
    expect(result.current.design.canUndo).toBe(false);

    act(() => result.current.design.redo());
    expect(result.current.blank.variant?.id).toBe("tee-wh-m");
  });

  it("puts the piece back on the blank it was on, with its spot", async () => {
    const { result } = renderHook(useBlankStudio);
    await waitFor(() => expect(result.current.blank.product?.id).toBe("tee"));
    act(() => result.current.design.switchSpot("back"));
    await settle();

    act(() => result.current.design.arm());
    await act(async () => {
      await result.current.blank.chooseProduct("hoodie");
    });
    await settle();
    // The hoodie has no back, so the piece moved to the front.
    expect(result.current.blank.product?.id).toBe("hoodie");
    expect(result.current.design.placement).toBe("front");

    act(() => result.current.design.undo());
    await waitFor(() => expect(result.current.blank.product?.id).toBe("tee"));
    expect(result.current.blank.variant?.id).toBe("tee-bk-m");
    expect(result.current.design.placement).toBe("back");
    // The tee's detail was already known: undo does not fetch it again.
    expect(api.getCatalogProduct).toHaveBeenCalledTimes(2);
  });

  it("undoes back onto an all-over blank and can still redo", async () => {
    const { result } = renderHook(useBlankStudio);
    await waitFor(() => expect(result.current.blank.product?.id).toBe("tee"));
    act(() => result.current.design.arm());
    await act(async () => {
      await result.current.blank.chooseProduct("aop");
    });
    await settle();
    expect(result.current.blank.garment?.templateId).toBe("aop-hoodie");
    await act(async () => {
      await result.current.blank.chooseProduct("hoodie");
    });
    await settle();

    act(() => result.current.design.undo());
    await waitFor(() => expect(result.current.blank.product?.id).toBe("aop"));
    await settle();
    // Following the blank back did not count as an edit, so redo is still there.
    expect(result.current.design.canRedo).toBe(true);
    act(() => result.current.design.redo());
    await waitFor(() => expect(result.current.blank.product?.id).toBe("hoodie"));
  });

  it("brings the designer's lime back after an all-over switch was undone and redone", async () => {
    const { result } = renderHook(useBlankStudio);
    await waitFor(() => expect(result.current.blank.product?.id).toBe("tee"));
    expect(starterInk(result.current.design.layers)).toBe("#d6ff3c");
    act(() => result.current.design.arm());
    await act(async () => {
      await result.current.blank.chooseProduct("aop");
    });
    await settle();
    // Lime does not read on the all-over body, so the studio swapped it.
    expect(starterInk(result.current.design.layers)).not.toBe("#d6ff3c");

    act(() => result.current.design.undo());
    await waitFor(() => expect(result.current.blank.product?.id).toBe("tee"));
    expect(starterInk(result.current.design.layers)).toBe("#d6ff3c");
    act(() => result.current.design.redo());
    await waitFor(() => expect(result.current.blank.product?.id).toBe("aop"));
    expect(starterInk(result.current.design.layers)).not.toBe("#d6ff3c");
    await settle();

    await act(async () => {
      await result.current.blank.chooseProduct("hoodie");
    });
    await waitFor(() => expect(starterInk(result.current.design.layers)).toBe("#d6ff3c"));
  });

  it("puts art on the spot on screen when the new blank has no spot it was asked for", async () => {
    const { result } = renderHook(useBlankStudio);
    await waitFor(() => expect(result.current.blank.product?.id).toBe("tee"));
    act(() => result.current.design.switchSpot("back"));
    // Art was asked for on the tee's back; the designer moved to the hoodie, which has no back.
    await act(async () => {
      await result.current.blank.chooseProduct("hoodie");
    });
    expect(result.current.design.placement).toBe("front");
    let landed = "";
    act(() => {
      landed = result.current.actions.addArt("data:art", "data:art", "back");
    });
    expect(landed).toBe("moved");
    expect(result.current.design.layers.at(-1)).toMatchObject({ type: "image", src: "data:art" });
    expect(result.current.design.active?.type).toBe("image");
  });

  it("puts a late picture on the spot it was asked for, not the one on screen", async () => {
    const { result } = renderHook(useBlankStudio);
    await waitFor(() => expect(result.current.blank.product?.id).toBe("tee"));
    const art = { id: "img-late", type: "image" as const, src: "data:x", x: 0.5, y: 0.45, scale: 1, rotation: 0 };
    act(() => result.current.design.switchSpot("back"));
    let landed = "";
    act(() => {
      landed = result.current.design.addLayer(art, "front");
    });
    expect(landed).toBe("away");
    expect(result.current.design.layers).toEqual([]);
    expect(result.current.design.spotLayers.front?.map((layer) => layer.id)).toEqual(["tagline", "img-late"]);
  });
});
