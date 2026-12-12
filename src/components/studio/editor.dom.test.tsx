import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPrintfulProvider } from "@/lib/pod/printful";
import { createSandboxProvider } from "@/lib/pod/sandbox";

/** The studio against the real sandbox catalog and a mocked Printful catalog. */
const harness = vi.hoisted(() => ({
  mode: "sandbox" as "sandbox" | "live",
  // The designer's studio kit: none (signed out) unless a case sets one.
  kit: null as null | { id: string; name: string; colours?: { inks: { name: string; hex: string }[]; garments: string[] } },
}));

const TRACKSUIT = [
  {
    id: 388,
    name: "All-Over Hoodie",
    type: "Hoodie",
    techniques: [{ key: "dtg", display_name: "DTG", is_default: true }],
    placements: [{ placement: "front", technique: "dtg", title: "Front" }],
  },
  {
    id: 400,
    name: "All-Over Joggers",
    type: "Joggers",
    techniques: [{ key: "dtg", display_name: "DTG", is_default: true }],
    placements: [{ placement: "front", technique: "dtg", title: "Front" }],
  },
  {
    id: 801,
    name: "All-Over Track Jacket",
    type: "Jacket",
    techniques: [{ key: "dtg", display_name: "DTG", is_default: true }],
    placements: [{ placement: "front", technique: "dtg", title: "Front" }],
  },
];

const TEE = {
  id: 586,
  name: "Garment-Dyed Heavyweight T-Shirt",
  type: "T-Shirt",
  techniques: [{ key: "dtg", display_name: "DTG", is_default: true }],
  placements: [{ placement: "front", technique: "dtg", title: "Front" }],
};

function printfulFetch(input: RequestInfo | URL): Response {
  const url = String(input);
  if (url.includes("/catalog-variants")) {
    return Response.json({
      data: [
        {
          id: 9001,
          name: "Printed M",
          size: "M",
          color: "Printed",
          color_code: "#c4a6e0",
          placement_dimensions: [{ placement: "front", width: 12, height: 16 }],
        },
        {
          id: 15115,
          name: "Black M",
          size: "M",
          color: "Black",
          color_code: "#1b1b1c",
          placement_dimensions: [{ placement: "front", width: 12, height: 16 }],
        },
      ],
    });
  }
  if (url.includes("/prices")) {
    return Response.json({
      data: {
        currency: "USD",
        variants: [9001, 15115].map((id) => ({
          id,
          techniques: [{ technique_key: "dtg", discounted_price: "40.75" }],
        })),
      },
    });
  }
  const id = url.match(/catalog-products\/(\d+)/)?.[1];
  if (id) {
    const found = [TEE, ...TRACKSUIT].find((item) => String(item.id) === id) ?? null;
    return Response.json({ data: found });
  }
  return Response.json({
    data: [TEE, ...TRACKSUIT],
    paging: { total: 4, offset: 0, limit: 24 },
  });
}

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => async () => undefined,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));

vi.mock("@/lib/studio/pieces-api", () => ({
  allPieces: async () => ({ shelves: [], count: 0 }),
}));

vi.mock("@/lib/ai/api", () => ({
  suggestLines: async () => [],
}));

// Signed out, as the real client ends up here with no server. The real Better Auth
// session store cleans up on a 1s timer that can fire after the test window is gone.
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));

vi.mock("@/lib/studio/api", () => {
  const sandbox = createSandboxProvider(new Map(), 2);
  const live = createPrintfulProvider({
    apiKey: "pk_test",
    fetchImpl: (input) => Promise.resolve(printfulFetch(input)),
    markup: 2,
  });
  const provider = () => (harness.mode === "live" ? live : sandbox);
  return {
    listCatalog: async () => provider().listProducts({ offset: 0, limit: 24 }),
    getCatalogProduct: async ({ data }: { data: { productId: string } }) =>
      provider().getProduct(data.productId),
    myCollections: async () => [],
    myDesign: async () => {
      throw new Error("no design");
    },
    savePiece: async () => ({ id: "design-1" }),
    publishPiece: async () => ({ id: "design-1" }),
    cartAdd: async () => undefined,
    addCollection: async () => ({ id: "c", name: "Capsules", count: 0 }),
    getStudioConfig: async () => ({ podMode: harness.mode, photoMockups: false }),
    keepSpotFile: async () => ({ id: "file-1" }),
    photoMockup: async () => ({ taskId: "1", status: "completed", photos: [] }),
    photoMockupStatus: async () => ({ taskId: "1", status: "completed", photos: [] }),
  };
});

vi.mock("@/components/studio/use-studio-kit", () => ({
  useStudioKit: () => harness.kit,
  forgetStudioKits: () => undefined,
}));

import { Editor } from "./editor";

describe("the studio's pieces", () => {
  it("lists the house pieces on live Printful and never an all-over piece", async () => {
    harness.mode = "live";
    render(<Editor designId="" />);
    expect(
      await screen.findByRole("heading", { name: "Garment-Dyed Heavyweight T-Shirt" }),
    ).toBeTruthy();
    expect(screen.queryByText("All-Over Hoodie")).toBeNull();
  });
});

describe("a regular piece with art on every spot", () => {
  beforeEach(() => {
    harness.mode = "sandbox";
  });

  it("keeps each spot's art apart, marks the spots that print, and prices the extra ones", async () => {
    render(<Editor designId="" />);
    expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
    const chip = (name: RegExp) => screen.getByRole("button", { name });
    // The starter line sits on the front only.
    expect(chip(/^Front, has art$/)).toBeTruthy();
    const starter = () => screen.queryAllByRole("button", { name: "YOUR NAME" });
    expect(starter().length).toBeGreaterThan(0);
    expect(screen.queryByText(/Includes/)).toBeNull();

    fireEvent.click(chip(/^Back$/));
    expect(starter()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findByRole("button", { name: "Back, has art" })).toBeTruthy();
    expect(screen.getByText(/2 spots print on this piece/)).toBeTruthy();
    // The back is $6.75 at Printful, marked up 2x in this harness and rounded up to a whole dollar.
    expect(screen.getByText("Includes $14 for the extra print spots.")).toBeTruthy();

    fireEvent.click(chip(/^Front, has art$/));
    expect(starter().length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("button", { name: "NEW" })).toEqual([]);
  });

  it("names the mix charge for a printed front and a stitched wrist, apart from the wrist's own", async () => {
    render(<Editor designId="" />);
    expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
    fireEvent.click(document.querySelector('[data-piece-id="hoodie-pullover"]')!);
    expect(await screen.findByRole("heading", { name: "Premium Pullover Hoodie" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Left wrist \(stitched\)$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findByRole("button", { name: "Left wrist (stitched), has art" })).toBeTruthy();
    // The wrist is $3.57 and printing and stitching one piece $6.75 at Printful, each marked up 2x and rounded up.
    expect(screen.getByText("Includes $8 for the stitched and extra spots, and $14 for printing and stitching one piece.")).toBeTruthy();
  });
});

describe("a brand's garment colours", () => {
  beforeEach(() => {
    harness.mode = "sandbox";
    window.localStorage.clear();
  });
  afterEach(() => {
    harness.kit = null;
  });

  const row = () => screen.getByRole("group", { name: "Colour" });
  const colours = () => within(row()).getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);

  it("shows only the brand's colours and the one on the piece, with All colours one tap away", async () => {
    harness.kit = { id: "", name: "", colours: { inks: [], garments: ["ivory", "white"] } };
    render(<Editor designId="" />);
    expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
    // A fresh piece opens on the blank's first colour, Black, which stays in reach.
    expect(colours()).toEqual(["Black", "Ivory", "White", "All colours"]);
    fireEvent.click(within(row()).getByRole("button", { name: "All colours" }));
    expect(colours().slice(0, 2)).toEqual(["Ivory", "White"]);
    expect(colours()).toContain("Pepper");
    expect(colours().at(-1)).toBe("All colours");
  });

  it("shows every colour and says so when none of the brand's come on this blank", async () => {
    harness.kit = { id: "", name: "", colours: { inks: [], garments: ["neon-green"] } };
    render(<Editor designId="" />);
    expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
    expect(colours()).toContain("Pepper");
    expect(colours()).not.toContain("All colours");
    expect(screen.getByText("None of your colours come on this blank.")).toBeTruthy();
  });
});
