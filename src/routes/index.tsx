import { createFileRoute } from "@tanstack/react-router";
import { HomePage } from "@/components/site/home";
import site from "@/lib/og/site.json";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ name: "description", content: site.description }] }),
  component: Home,
});

function Home() {
  return <HomePage />;
}
