import { createFileRoute } from "@tanstack/react-router";
import type { ClaudeKeyCheck } from "@/lib/ai/claude.server";

/** Ten minutes, so a stranger refreshing this page can't turn it into traffic to Anthropic. */
const KEEP_MS = 10 * 60 * 1000;

type Kept = { at: number; result: ClaudeKeyCheck };
const kept = globalThis as typeof globalThis & { __srClaudeKeyCheck?: Kept };

/**
 * Says whether the shop's Claude key works, without spending anything or showing the key.
 * The live-site check reads it after every deploy.
 */
export const Route = createFileRoute("/api/health/claude")({
  server: {
    handlers: {
      GET: async () => {
        const now = Date.now();
        const hit = kept.__srClaudeKeyCheck;
        let result: ClaudeKeyCheck;
        if (hit && now - hit.at < KEEP_MS) {
          result = hit.result;
        } else {
          const { checkClaudeKey } = await import("@/lib/ai/claude.server");
          result = await checkClaudeKey();
          kept.__srClaudeKeyCheck = { at: now, result };
        }
        return Response.json(result, { headers: { "cache-control": "no-store" } });
      },
    },
  },
});
