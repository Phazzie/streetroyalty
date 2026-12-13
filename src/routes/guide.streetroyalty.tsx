import { createFileRoute, redirect } from "@tanstack/react-router";

// The old Street Royalty house shop's guide. Old links land on Chey Society's guide.
export const Route = createFileRoute("/guide/streetroyalty")({
  beforeLoad: () => {
    throw redirect({
      to: "/guide/$handle",
      params: { handle: "cheysociety" },
      statusCode: 301,
    });
  },
});
