import { createFileRoute } from "@tanstack/react-router";
import { MadePage } from "@/components/made/made-page";
import { pageTitle } from "@/lib/brand/platform";

export const Route = createFileRoute("/made")({
  head: () => ({ meta: [{ title: pageTitle("How it's made") }] }),
  component: MadePage,
});
