import { createFileRoute } from "@tanstack/react-router";
import { AiBudgetsBoard } from "@/components/budgets/board";
import { StudioShell } from "@/components/studio/shell";

export const Route = createFileRoute("/budgets")({ component: BudgetsPage });

/** Who gets how much Claude a day. The board checks, on the server, that the viewer runs the shop. */
function BudgetsPage() {
  return (
    <StudioShell current="/budgets">
      <AiBudgetsBoard />
    </StudioShell>
  );
}
