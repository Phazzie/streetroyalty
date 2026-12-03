import { createFileRoute, redirect } from "@tanstack/react-router";

// The episodes were a plan for a show that was never shot. Old links land in the studio.
export const Route = createFileRoute("/episodes")({
  beforeLoad: () => {
    throw redirect({ to: "/studio", statusCode: 301 });
  },
});
