import { useEffect, useState } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { myStudioKit } from "@/lib/studio/studio-kit-api";
import type { StudioKit } from "@/lib/studio/studio-kit";

// One ask per signed-in designer per page load, shared by every screen that wants the kit.
// A failed ask is forgotten, so the next screen to want the kit asks again.
const asked = new Map<string, Promise<StudioKit | null>>();

/** Forgets the asks. For tests. */
export function forgetStudioKits() {
  asked.clear();
}

/**
 * The signed-in designer's studio kit, or null while signed out, while the session loads,
 * or when the ask fails. It only decides what the studio shows; the AI routes look the kit
 * up on the server.
 */
export function useStudioKit(): StudioKit | null {
  const { user } = useCurrentUserState();
  const userId = user?.id ?? "";
  const [got, setGot] = useState<{ userId: string; kit: StudioKit | null } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    let ask = asked.get(userId);
    if (!ask) {
      ask = myStudioKit().catch(() => {
        asked.delete(userId);
        return null;
      });
      asked.set(userId, ask);
    }
    void ask.then((kit) => {
      if (live) setGot({ userId, kit });
    });
    return () => {
      live = false;
    };
  }, [userId]);

  return userId && got?.userId === userId ? got.kit : null;
}
