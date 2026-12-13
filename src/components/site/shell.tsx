import { CheyWordmark } from "@/components/chey/wordmark";
import { useEffect, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "@tanstack/react-router";
import { Menu, ShoppingBag, UserRound, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { PLATFORM } from "@/lib/brand/platform";

/** The big doors. The phone menu shows them large. */
const NAV = [
  { to: "/rack", label: "The Rack" },
  { to: "/studio", label: "Studio" },
  { to: "/pieces", label: "All pieces" },
] as const;

/** Smaller doors, shown under the big ones in the phone menu. */
const MORE = [
  { to: "/chey", label: "Chey Society" },
  { to: "/made", label: "How it's made" },
  { to: "/me", label: "Your page" },
] as const;

export function Wordmark({ className }: { className?: string }) {
  return (
    <Link
      to="/"
      className={cn("flex items-center gap-2.5 text-fg", className)}
      aria-label={`${PLATFORM.name}, home`}
    >
      <CheyWordmark className="text-[1.7rem]" />
    </Link>
  );
}

function CartLink() {
  return (
    <Link
      to="/cart"
      className="grid h-11 w-11 place-items-center rounded-full text-fg transition-colors duration-150 hover:bg-fg/10"
      aria-label="Cart"
    >
      <ShoppingBag className="h-5 w-5" strokeWidth={2} />
    </Link>
  );
}

function AccountLink() {
  const { user } = useCurrentUserState();
  return (
    <Link
      to={user ? "/gallery" : "/login"}
      className="grid h-11 w-11 place-items-center rounded-full text-fg transition-colors duration-150 hover:bg-fg/10"
      aria-label={user ? "Your saved pieces" : "Sign in"}
    >
      <UserRound className="h-5 w-5" strokeWidth={2} />
    </Link>
  );
}

/** The menu's quiet links: a full 44px tap at every width the menu opens at (below md). */
const DRAWER_LINK = "inline-flex min-h-11 items-center";

function MobileMenu() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="grid h-11 w-11 place-items-center rounded-full text-fg transition-colors duration-150 hover:bg-fg/10 md:hidden"
          aria-label="Open the menu"
        >
          <Menu className="h-5 w-5" strokeWidth={2} />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content className="night scrim-in fixed inset-0 z-50 flex flex-col overflow-y-auto px-5 py-4 focus:outline-none">
          <div className="flex items-center justify-between">
            <Dialog.Title asChild>
              <span className="flex items-center gap-2.5">
                <CheyWordmark className="text-[1.7rem]" />
              </span>
            </Dialog.Title>
            <Dialog.Description className="sr-only">Site menu</Dialog.Description>
            <Dialog.Close asChild>
              <button
                type="button"
                className="grid h-11 w-11 place-items-center rounded-full text-fg hover:bg-fg/10"
                aria-label="Close the menu"
              >
                <X className="h-5 w-5" />
              </button>
            </Dialog.Close>
          </div>
          <nav className="mt-6 flex flex-col gap-1" aria-label="Site">
            {NAV.map((item, index) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setOpen(false)}
                className="display hero-fade border-b border-line py-3 text-5xl text-fg"
                style={{ "--line-delay": `${60 + index * 50}ms` } as React.CSSProperties}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <nav className="mt-6 flex flex-wrap gap-2" aria-label="More">
            {MORE.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setOpen(false)}
                className="inline-flex min-h-11 items-center border border-line px-3.5 font-display text-xs tracking-widest text-fg uppercase"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="mt-auto flex flex-wrap gap-x-6 gap-y-2 pt-8 text-muted">
            <Link to="/gallery" onClick={() => setOpen(false)} className={DRAWER_LINK}>
              Saved pieces
            </Link>
            <Link to="/orders" onClick={() => setOpen(false)} className={DRAWER_LINK}>
              Orders
            </Link>
            <Link to="/login" onClick={() => setOpen(false)} className={DRAWER_LINK}>
              Sign in
            </Link>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SiteHeader({ overlay = false }: { overlay?: boolean }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    if (!overlay) return;
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [overlay]);

  const solid = !overlay || scrolled;

  return (
    <header
      className={cn(
        "night inset-x-0 top-0 z-40 transition-[background-color,border-color] duration-300 print:hidden",
        overlay ? "fixed" : "sticky",
        solid
          ? "border-b border-line bg-night/90 backdrop-blur-md"
          : "border-b border-transparent bg-transparent",
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Wordmark />
        <nav className="ml-6 hidden items-center gap-1 md:flex" aria-label="Site">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="rounded-full px-3.5 py-2 font-display text-xs tracking-widest text-fg uppercase transition-colors duration-150 hover:bg-fg/10"
              activeProps={{ className: "bg-fg/10 text-accent" }}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center">
          <AccountLink />
          <CartLink />
          <MobileMenu />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="night border-t border-line print:hidden">
      <div className="mx-auto grid w-full max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
        <div>
          <Wordmark />
          <p className="mt-4 max-w-xs text-muted">{PLATFORM.tagline}</p>
        </div>
        <FooterColumn
          title="Wear"
          links={[
            { to: "/rack", label: "The rack" },
            { to: "/chey", label: "Chey Society" },
            { to: "/cart", label: "Cart" },
            { to: "/orders", label: "Orders" },
          ]}
        />
        <FooterColumn
          title="Make"
          links={[
            { to: "/studio", label: "Design studio" },
            { to: "/gallery", label: "Saved pieces" },
            { to: "/me", label: "Your page" },
          ]}
        />
        <FooterColumn
          title="Know"
          links={[
            { to: "/made", label: "How it's made" },
            { to: "/sizes", label: "Size guide" },
            { to: "/shipping", label: "Shipping" },
            { to: "/returns", label: "Returns" },
          ]}
        />
        <FooterColumn
          title="Help"
          links={[
            { to: "/contact", label: "Contact" },
            { to: "/privacy", label: "Privacy" },
            { to: "/terms", label: "Terms" },
          ]}
        />
      </div>
      <div className="border-t border-line">
        <p className="mx-auto w-full max-w-7xl px-4 py-5 text-sm text-subtle sm:px-6">
          {PLATFORM.name}. Previews are generated. Pieces are made to order.
        </p>
      </div>
    </footer>
  );
}

function FooterColumn({
  title,
  links,
}: {
  title: string;
  links: {
    to:
      | "/rack"
      | "/chey"
      | "/cart"
      | "/orders"
      | "/studio"
      | "/gallery"
      | "/me"
      | "/login"
      | "/made"
      | "/shipping"
      | "/returns"
      | "/sizes"
      | "/contact"
      | "/privacy"
      | "/terms";
    label: string;
  }[];
}) {
  return (
    <nav aria-label={title}>
      <p className="eyebrow text-subtle">{title}</p>
      <ul className="mt-4 flex flex-col sm:gap-2.5">
        {links.map((link) => (
          <li key={link.to}>
            {/* A 44px-tall, text-wide tap on a phone; the plain text link from sm up. */}
            <Link to={link.to} className="inline-flex min-h-11 min-w-11 items-center text-fg underline-offset-4 hover:underline sm:inline sm:min-h-0 sm:min-w-0">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function SiteShell({
  children,
  overlayHeader = false,
  theme = "night",
}: {
  children: ReactNode;
  overlayHeader?: boolean;
  theme?: "night" | "paper";
}) {
  return (
    <div
      className={cn(
        "flex min-h-dvh flex-col overflow-x-clip",
        theme === "paper" ? "paper" : "night",
      )}
    >
      <a
        href="#site-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-accent focus:px-3 focus:py-2 focus:text-accent-fg print:hidden"
      >
        Skip to the page
      </a>
      <SiteHeader overlay={overlayHeader} />
      <main id="site-main" className="min-w-0 flex-1">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
