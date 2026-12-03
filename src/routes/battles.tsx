import { createFileRoute, redirect } from "@tanstack/react-router";

// Battles put two rack pieces head to head. The pieces are still on the rack. Old links land there.
export const Route = createFileRoute("/battles")({
  beforeLoad: () => {
    throw redirect({ to: "/rack", statusCode: 301 });
  },
});
