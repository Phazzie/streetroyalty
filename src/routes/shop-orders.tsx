import { createFileRoute } from "@tanstack/react-router";
import { ShopOrdersBoard } from "@/components/shop-orders/board";
import { StudioShell } from "@/components/studio/shell";

export const Route = createFileRoute("/shop-orders")({ component: ShopOrdersPage });

/** The back room for paid orders. The board itself checks, on the server, that the viewer runs the shop. */
function ShopOrdersPage() {
  return (
    <StudioShell current="/shop-orders">
      <ShopOrdersBoard />
    </StudioShell>
  );
}
