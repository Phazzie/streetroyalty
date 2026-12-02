import { createFileRoute } from "@tanstack/react-router";
import { CheyPage } from "@/components/chey/chey-page";

export const Route = createFileRoute("/chey")({
  head: () => ({
    meta: [
      { title: "Chey Society · Street Royalty" },
      { name: "description", content: "Chey Society: black and red, her mark on made-to-order pieces." },
    ],
  }),
  component: CheyPage,
});
