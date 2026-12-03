import { createFileRoute, redirect } from "@tanstack/react-router";

// "Do the math" priced a piece by hand. Each rack piece shows where its money goes. Old links land in the studio.
export const Route = createFileRoute("/math")({
  beforeLoad: () => {
    throw redirect({ to: "/studio", statusCode: 301 });
  },
});
