import { createFileRoute } from "@tanstack/react-router";
import { CheyPage } from "@/components/chey/chey-page";

export const Route = createFileRoute("/chey")({
  head: () => ({
    meta: [
      { title: "Chey Society · Street Royalty" },
      { name: "description", content: "Chey Society: black, red and quiet about it. Her mark on made-to-order pieces." },
    ],
  }),
  component: CheyPage,
});
