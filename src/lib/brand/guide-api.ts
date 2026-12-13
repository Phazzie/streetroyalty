import { createServerFn } from "@tanstack/react-start";

/** The handle asked for, trimmed and cut to 64 characters, whatever was sent. */
export function guideAsk(input: { handle?: unknown } | undefined): { handle: string } {
  return {
    handle: String(input?.handle ?? "")
      .trim()
      .slice(0, 64),
  };
}

/**
 * Open: a brand's guide is public like its store page. No viewer is read: everyone gets the
 * same sheet.
 */
export const brandGuide = createServerFn({ method: "GET" })
  .validator((input: { handle?: string }) => guideAsk(input))
  .handler(async ({ data }) => {
    const { brandGuideFor } = await import("./guide.server.ts");
    return brandGuideFor(data.handle);
  });
