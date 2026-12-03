import { createFileRoute, redirect } from "@tanstack/react-router";

// "Say it" turned a sentence into a starting design. The studio does that now. Old links land there.
export const Route = createFileRoute("/say")({
  beforeLoad: () => {
    throw redirect({ to: "/studio", statusCode: 301 });
  },
});
