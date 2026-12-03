import { useState } from "react";
import type { Studio } from "@/components/studio/use-studio";
import type { DesignIssue } from "@/lib/studio/design-check";

/** Puts a fix on the piece as one undo step, and says so. */
export function useApplyFix(studio: Studio) {
  const [fixing, setFixing] = useState("");
  async function apply(issue: DesignIssue) {
    if (!issue.fix || fixing) return;
    setFixing(issue.id);
    try {
      const result = await studio.chat.applyDesignOps(issue.fix.ops);
      studio.status.setNote(
        result.changed === 0
          ? (result.skipped[0] ?? "That fix didn't take.")
          : result.skipped.length > 0
            ? `${issue.fix.label}: only part of it took (${result.skipped[0]}). Undo puts it back.`
            : `${issue.fix.label}: done. Undo puts it back.`,
      );
    } finally {
      setFixing("");
    }
  }
  return { fixing, apply };
}
