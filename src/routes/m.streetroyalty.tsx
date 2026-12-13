import { createFileRoute, redirect } from "@tanstack/react-router";

// The old Street Royalty house shop. Old links land on Chey Society's shop.
export const Route = createFileRoute("/m/streetroyalty")({
  beforeLoad: () => {
    throw redirect({
      to: "/m/$handle",
      params: { handle: "cheysociety" },
      statusCode: 301,
    });
  },
});
