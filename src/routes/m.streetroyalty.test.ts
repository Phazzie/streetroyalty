import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { Route as HandleRoute } from "./m.$handle.tsx";
import { Route } from "./m.streetroyalty.tsx";

describe("the old Street Royalty house shop", () => {
  it("answers /m/streetroyalty with a permanent redirect to /m/cheysociety", () => {
    const beforeLoad = Route.options.beforeLoad;
    expect(beforeLoad).toBeTypeOf("function");
    try {
      beforeLoad?.({} as never);
      throw new Error("expected a redirect");
    } catch (error) {
      expect(isRedirect(error)).toBe(true);
      const moved = error as Response & { options: { to?: string; statusCode?: number } };
      expect(moved.status).toBe(301);
      expect(moved.options).toMatchObject({ to: "/m/$handle", params: { handle: "cheysociety" }, statusCode: 301 });
    }
  });

  it("leaves every other maker handle on the shared maker route", () => {
    expect(HandleRoute.options.beforeLoad).toBeUndefined();
    expect(HandleRoute.id ?? "/m/$handle").toBeTruthy();
  });
});
