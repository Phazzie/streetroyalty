import { createServerFn } from "@tanstack/react-start";

/**
 * Open: a brand's guide is public like its store page. No viewer is read: everyone gets the
 * same sheet.
 */
export const brandGuide = createServerFn({ method: "GET" })
  .validator((input: { handle?: string }) => ({
    handle: String(input?.handle ?? "")
      .trim()
      .slice(0, 64),
  }))
  .handler(async ({ data }) => {
    const { brandGuideFor } = await import("./guide.server.ts");
    return brandGuideFor(data.handle);
  });
