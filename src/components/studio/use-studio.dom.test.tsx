import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { StudioKit } from "@/lib/studio/studio-kit";
import { useDesign } from "./use-design";
import { useStarterName } from "./use-studio";

/** The studio's link from the designer's kit to a fresh piece's starter words. */

function useFresh({ kit, designId }: { kit: StudioKit | null; designId: string }) {
  const design = useDesign();
  useStarterName(design, kit, designId);
  return design;
}

const MOTH = { id: "", name: "Moth & Rust" };
const words = (design: ReturnType<typeof useDesign>) => (design.layers[0]?.type === "text" ? design.layers[0].text : "");

describe("the starter words when the kit lands", () => {
  it("take the designer's name when the kit lands before any edit, with no undo step", () => {
    const { result, rerender } = renderHook(useFresh, { initialProps: { kit: null as StudioKit | null, designId: "" } });
    expect(words(result.current)).toBe("YOUR NAME");
    rerender({ kit: MOTH, designId: "" });
    expect(words(result.current)).toBe("MOTH & RUST");
    expect(result.current.canUndo).toBe(false);
  });

  it("stay as the designer left them when the kit lands after an edit", () => {
    const { result, rerender } = renderHook(useFresh, { initialProps: { kit: null as StudioKit | null, designId: "" } });
    act(() => result.current.arm());
    act(() => result.current.patchAnywhere("tagline", { text: "MINE" }));
    rerender({ kit: MOTH, designId: "" });
    expect(words(result.current)).toBe("MINE");
  });

  it("are left alone on a saved design, and for a kit with no name", () => {
    const saved = renderHook(useFresh, { initialProps: { kit: null as StudioKit | null, designId: "design-1" } });
    saved.rerender({ kit: MOTH, designId: "design-1" });
    expect(words(saved.result.current)).toBe("YOUR NAME");
    const unnamed = renderHook(useFresh, { initialProps: { kit: null as StudioKit | null, designId: "" } });
    unnamed.rerender({ kit: { id: "", name: "" }, designId: "" });
    expect(words(unnamed.result.current)).toBe("YOUR NAME");
  });
});
