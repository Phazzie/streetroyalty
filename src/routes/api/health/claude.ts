import { createFileRoute } from "@tanstack/react-router";
import { keptClaudeKeyCheck } from "@/lib/ai/claude-key-health.server";

/**
 * Says whether the shop's Claude key can use the shop's model, without spending anything or
 * showing the key. The live-site check reads it after every deploy.
 */
export const Route = createFileRoute("/api/health/claude")({
  server: {
    handlers: {
      GET: async () =>
        Response.json(await keptClaudeKeyCheck(), { headers: { "cache-control": "no-store" } }),
    },
  },
});
