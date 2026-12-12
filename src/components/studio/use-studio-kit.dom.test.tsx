import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetStudioKits, useStudioKit } from "./use-studio-kit";

const mocks = vi.hoisted(() => ({
  session: { user: null as { id: string } | null, isPending: false },
  myStudioKit: vi.fn(),
}));
vi.mock("@/lib/auth/use-current-user", () => ({ useCurrentUserState: () => mocks.session }));
vi.mock("@/lib/studio/studio-kit-api", () => ({ myStudioKit: mocks.myStudioKit }));

beforeEach(() => {
  forgetStudioKits();
  mocks.myStudioKit.mockReset();
  mocks.session = { user: null, isPending: false };
});

describe("the designer's kit in the browser", () => {
  it("is null with no ask while signed out or while the session loads", () => {
    const { result, rerender } = renderHook(useStudioKit);
    expect(result.current).toBeNull();
    mocks.session = { user: null, isPending: true };
    rerender();
    expect(result.current).toBeNull();
    expect(mocks.myStudioKit).not.toHaveBeenCalled();
  });

  it("is asked for once per signed-in designer, however many screens want it", async () => {
    mocks.session = { user: { id: "ada" }, isPending: false };
    mocks.myStudioKit.mockResolvedValue({ id: "", name: "Moth & Rust" });
    const one = renderHook(useStudioKit);
    const two = renderHook(useStudioKit);
    await waitFor(() => expect(one.result.current).toEqual({ id: "", name: "Moth & Rust" }));
    await waitFor(() => expect(two.result.current).toEqual({ id: "", name: "Moth & Rust" }));
    expect(mocks.myStudioKit).toHaveBeenCalledTimes(1);
  });

  it("is null when the ask fails, and the next screen asks again", async () => {
    mocks.session = { user: { id: "bo" }, isPending: false };
    mocks.myStudioKit.mockRejectedValueOnce(new Error("down"));
    const { result } = renderHook(useStudioKit);
    await waitFor(() => expect(mocks.myStudioKit).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBeNull();
    mocks.myStudioKit.mockResolvedValueOnce({ id: "", name: "Bo" });
    const later = renderHook(useStudioKit);
    await waitFor(() => expect(later.result.current).toEqual({ id: "", name: "Bo" }));
    expect(mocks.myStudioKit).toHaveBeenCalledTimes(2);
  });

  it("drops the last designer's kit when someone else signs in", async () => {
    mocks.session = { user: { id: "ada" }, isPending: false };
    mocks.myStudioKit.mockResolvedValueOnce({ id: "chey-society", name: "Chey Society" });
    const { result, rerender } = renderHook(useStudioKit);
    await waitFor(() => expect(result.current?.id).toBe("chey-society"));
    mocks.session = { user: { id: "bo" }, isPending: false };
    mocks.myStudioKit.mockResolvedValueOnce({ id: "", name: "" });
    rerender();
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toEqual({ id: "", name: "" }));
  });
});
