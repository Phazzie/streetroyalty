import { createFileRoute, redirect } from "@tanstack/react-router";

// The Outfit Lab is gone. Trying a piece on happens on its rack page now. Old links land on the rack.
export const Route = createFileRoute("/lab")({
  beforeLoad: () => {
    throw redirect({ to: "/rack", statusCode: 301 });
  },
});
