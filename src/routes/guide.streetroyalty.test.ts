import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { Route as HandleRoute } from "./guide.$handle.tsx";
import { Route } from "./guide.streetroyalty.tsx";

describe("the old Street Royalty house shop's guide", () => {
  it("answers /guide/streetroyalty with a permanent redirect to /guide/cheysociety", () => {
    const beforeLoad = Route.options.beforeLoad;
    expect(beforeLoad).toBeTypeOf("function");
    let thrown: unknown;
    try {
      beforeLoad?.({} as never);
    } catch (error) {
      thrown = error;
    }
    expect(isRedirect(thrown)).toBe(true);
    const moved = thrown as Response & { options: { to?: string; statusCode?: number } };
    expect(moved.status).toBe(301);
    expect(moved.options).toMatchObject({
      to: "/guide/$handle",
      params: { handle: "cheysociety" },
      statusCode: 301,
    });
  });

  it("leaves every other handle on the shared guide route", () => {
    expect(HandleRoute.options.beforeLoad).toBeUndefined();
  });
});
