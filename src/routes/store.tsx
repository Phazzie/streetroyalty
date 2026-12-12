import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { StoreEditor } from "@/components/stores/store-editor";
import { Note, StudioShell } from "@/components/studio/shell";
import { Button } from "@/components/ui/button";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import type { makerPage } from "@/lib/social/api";
import { makerShopUpTo } from "@/lib/social/maker-pages";
import { getMyStore } from "@/lib/stores/api";

export const Route = createFileRoute("/store")({
  component: StorePage,
  head: () => ({ meta: [{ title: "Your brand" }] }),
});

type Loaded = {
  store: Awaited<ReturnType<typeof getMyStore>>;
  shop: Exclude<Awaited<ReturnType<typeof makerPage>>, { moved: string }>;
};

function StorePage() {
  const { user, isPending } = useCurrentUserState();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const viewerId = user?.id ?? "";

  useEffect(() => {
    if (!viewerId) {
      setLoaded(null);
      return;
    }
    let live = true;
    setError("");
    void getMyStore()
      .then(async (store) => {
        // As many pieces as the store list (200), so the window can pick from all of them.
        const shop = await makerShopUpTo(store.handle, 200);
        if ("moved" in shop) throw new Error("Your store did not load.");
        if (live) setLoaded({ store, shop });
      })
      .catch((reason: unknown) => {
        if (live) setError(reason instanceof Error ? reason.message : "Your store did not load.");
      });
    return () => {
      live = false;
    };
  }, [viewerId]);

  return (
    <StudioShell current="/me">
      <p className="tag">Your brand</p>
      <h1 className="mt-3 font-display text-4xl leading-none">
        {loaded ? loaded.store.name : "Your brand"}
      </h1>
      <p className="mt-3 max-w-2xl text-muted">
        Your name, mark, inks, blanks, type and voice. Your store page and hang tags wear it.
      </p>
      {!isPending && !user ? (
        <div className="empty-state mt-6">
          <p>Sign in to open your store.</p>
          <Button asChild className="mt-4">
            <Link to="/login">Sign in</Link>
          </Button>
        </div>
      ) : null}
      {error ? (
        <div className="mt-6">
          <Note>{error === "Unauthorized" ? "Your sign-in ran out. Sign in again." : error}</Note>
        </div>
      ) : null}
      {user && !loaded && !error ? <p className="mt-6 text-muted">Opening your store…</p> : null}
      {loaded ? (
        <StoreEditor
          store={loaded.store}
          shop={loaded.shop}
          // A name or handle save moves the heading and the store link with it.
          onProfile={(maker) =>
            setLoaded(
              (current) =>
                current && {
                  store: { ...current.store, name: maker.name, handle: maker.handle },
                  shop: { ...current.shop, maker: { ...current.shop.maker, ...maker } },
                },
            )
          }
        />
      ) : null}
    </StudioShell>
  );
}
