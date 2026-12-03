import { createFileRoute, redirect } from "@tanstack/react-router";

// The pattern lab drew cloth that no maker could print. Old links land in the studio.
export const Route = createFileRoute("/patterns")({
  beforeLoad: () => {
    throw redirect({ to: "/studio", statusCode: 301 });
  },
});
