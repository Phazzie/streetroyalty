import { createFileRoute, redirect } from "@tanstack/react-router";

// Old links to a single episode land in the studio too.
export const Route = createFileRoute("/episodes/$slug")({
  beforeLoad: () => {
    throw redirect({ to: "/studio", statusCode: 301 });
  },
});
