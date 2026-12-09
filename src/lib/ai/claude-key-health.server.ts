import type { ClaudeKeyCheck } from "./claude.server.ts";

/** Ten minutes, so a stranger refreshing this page can't turn it into traffic to Anthropic. */
const KEEP_MS = 10 * 60 * 1000;
/** An outage is worth asking about again sooner than a settled answer. */
const KEEP_UNREACHABLE_MS = 60 * 1000;

type Kept = { at: number; result: ClaudeKeyCheck };
const kept = globalThis as typeof globalThis & {
  __srClaudeKeyCheck?: Kept;
  __srClaudeKeyCheckRunning?: Promise<ClaudeKeyCheck>;
};

function fresh(hit: Kept | undefined, now: number): hit is Kept {
  if (!hit) return false;
  const keep = hit.result.claude === "unreachable" ? KEEP_UNREACHABLE_MS : KEEP_MS;
  return now - hit.at < keep;
}

/**
 * One answer for everyone: requests that arrive while a check is running wait for that
 * check instead of starting their own, so a burst sends Anthropic one request per instance.
 */
export async function keptClaudeKeyCheck(): Promise<ClaudeKeyCheck> {
  const hit = kept.__srClaudeKeyCheck;
  if (fresh(hit, Date.now())) return hit.result;
  if (!kept.__srClaudeKeyCheckRunning) {
    kept.__srClaudeKeyCheckRunning = (async () => {
      try {
        const { checkClaudeKey } = await import("./claude.server.ts");
        const result = await checkClaudeKey();
        kept.__srClaudeKeyCheck = { at: Date.now(), result };
        return result;
      } finally {
        kept.__srClaudeKeyCheckRunning = undefined;
      }
    })();
  }
  return kept.__srClaudeKeyCheckRunning;
}
