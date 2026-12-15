import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { FRONT_VIEWS, type StoreFrontProps } from "@/components/makers/fronts/store-front";
import { STORE_FRONTS } from "@/lib/brand/fronts";
import { DEFAULT_KIT, type BrandKit } from "@/lib/brand/kit";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import type { MakerProfile } from "@/lib/social/types";
import { DEFAULT_LOOK, type StoreLook } from "@/lib/stores/look";
import type { MyStore } from "@/lib/stores/my-store.server";
import { INKS } from "@/lib/studio/inks";

const api = vi.hoisted(() => ({
  saveMyKit: vi.fn(),
  describeMyStore: vi.fn(),
  setMyPiecePrice: vi.fn(),
}));
vi.mock("@/lib/stores/api", () => api);
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: { id: "ada" }, isPending: false }),
}));
vi.mock("@/lib/social/api", () => ({ updateProfile: vi.fn(), toggleCrown: vi.fn() }));
// The last blocker the editor asked the router for.
const blocker = vi.hoisted(() => ({
  opts: null as null | {
    shouldBlockFn: () => boolean;
    enableBeforeUnload?: boolean;
    disabled?: boolean;
  },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...rest }: { children: ReactNode; className?: string; hidden?: boolean }) => (
    <a href="/" className={rest.className} hidden={rest.hidden}>
      {children}
    </a>
  ),
  useNavigate: () => () => undefined,
  useBlocker: (opts: NonNullable<typeof blocker.opts>) => {
    blocker.opts = opts;
  },
}));

// The real store front, with every set of props it was drawn with kept for the checks.
const drawn = vi.hoisted(() => [] as StoreFrontProps[]);
vi.mock("@/components/makers/fronts/store-front", async (original) => {
  const real = await original<typeof import("@/components/makers/fronts/store-front")>();
  return {
    ...real,
    StoreFront: (props: StoreFrontProps) => {
      drawn.push(props);
      return <real.StoreFront {...props} />;
    },
  };
});

const { StoreEditor } = await import("./store-editor.tsx");

const maker = {
  handle: "bigmike",
  name: "Big Mike Customs",
  bio: "",
  joinedAt: "2026-01-02T00:00:00.000Z",
  pieces: 0,
  followers: 0,
  following: 0,
  crowns: 0,
  followedByMe: false,
  isMe: true,
} as MakerProfile;

const choices: MyStore["choices"] = {
  inks: INKS.map(({ name, hex }) => ({ name, hex })),
  garments: [
    { code: "black", name: "Black", hex: "#1b1b1c" },
    { code: "ivory", name: "Ivory", hex: "#fff4d9" },
    { code: "violet", name: "Violet", hex: "#9a8ad2" },
  ],
  spots: [
    { placement: "front", title: "Front" },
    { placement: "back", title: "Back" },
    { placement: "sleeve_left", title: "Left sleeve" },
    { placement: "label_inside", title: "Inside label" },
    { placement: "embroidery_chest_left", title: "Left chest (stitched)" },
    { placement: "embroidery_front", title: "Front" },
  ],
};

function storeWith(
  look: Partial<StoreLook> = {},
  kit: Partial<BrandKit> = {},
  rest: Partial<MyStore> = {},
): MyStore {
  const full = { ...DEFAULT_LOOK, ...look };
  return {
    handle: "bigmike",
    name: "Big Mike Customs",
    kind: "designer",
    look: full,
    pieces: [],
    earnings: {
      owedCents: 0,
      practice: true,
      piecesSold: 0,
      waitingCents: 0,
      takenBackCents: 0,
      disputedCents: 0,
    },
    rules: { houseBps: 0, minKeepCents: 0, fees: undefined },
    kit: {
      ...DEFAULT_KIT,
      name: "Big Mike Customs",
      store: { ...DEFAULT_KIT.store, ground: full.ground },
      palette: { ...DEFAULT_KIT.palette, accent: full.accent },
      ...kit,
    },
    kitLocked: null,
    choices,
    ...rest,
  } as MyStore;
}

function open(store = storeWith()) {
  drawn.length = 0;
  return render(
    <StoreEditor
      store={store}
      shop={{ maker, pieces: [], more: false, next: null, look: store.look, face: {} as never }}
      onProfile={() => undefined}
    />,
  );
}

const group = (name: string) => screen.getByRole("group", { name });
const chip = (groupName: string, name: string) =>
  within(group(groupName)).getByRole("button", { name: new RegExp(`^${name}`) });
const lastFront = () => drawn[drawn.length - 1]!;

async function save() {
  api.saveMyKit.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Save the brand" }));
  await waitFor(() => expect(api.saveMyKit).toHaveBeenCalled());
  return api.saveMyKit.mock.calls[0]![0].data as { look: StoreLook; kit: Record<string, unknown> };
}

describe("the brand sheet", () => {
  it("numbers its eight sections like a spec sheet, with the profile form bare", () => {
    open();
    for (const title of [
      "01 Name",
      "02 Mark",
      "03 Palette",
      "04 Blanks",
      "05 Type",
      "06 Voice",
      "07 Where the mark goes",
      "08 Store front",
    ]) {
      expect(screen.getByRole("heading", { level: 3, name: new RegExp(`^${title}`) })).toBeTruthy();
    }
    expect(screen.getByText("Handle")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "See your page" })).toBeNull();
    expect(screen.getByText(/Earned so far/)).toBeTruthy();
    expect(screen.getByText(/Your prices/)).toBeTruthy();
  });

  it("sets the accent from an ink, and names it on the swatch strip", async () => {
    open();
    fireEvent.click(chip("Accent", "Gold"));
    expect(chip("Accent", "Gold").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("swatch-strip").textContent).toContain("Accent · Gold");
    expect((await save()).look.accent).toBe("#d4a017");
  });

  it("keeps at most five extra colours and refuses the sixth in words", () => {
    open();
    for (const name of ["Gold", "Cream", "Lime", "Mint", "Cyan"])
      fireEvent.click(chip("Also prints in", name));
    fireEvent.click(chip("Also prints in", "Orange"));
    expect(screen.getByText("Five is the most. Drop one first.")).toBeTruthy();
    expect(chip("Also prints in", "Orange").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(chip("Also prints in", "Gold"));
    fireEvent.click(chip("Also prints in", "Orange"));
    expect(chip("Also prints in", "Orange").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("Five is the most. Drop one first.")).toBeNull();
  });

  it("disables an ink too faint on the ground, with the reason", () => {
    open();
    fireEvent.click(within(group("Ground")).getByRole("radio", { name: /Bone/ }));
    const white = chip("Accent", "White") as HTMLButtonElement;
    expect(white.disabled).toBe(true);
    expect(white.textContent).toContain("Too faint on Bone");
    expect((chip("Accent", "Royal") as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows a saved accent that isn't an ink as its own chip until it changes", () => {
    open(storeWith({ accent: "#9aa3ad" }));
    expect(chip("Accent", "Current \\(not an ink\\)").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(chip("Accent", "Red"));
    expect(within(group("Accent")).queryByText("Current (not an ink)")).toBeNull();
    cleanup();
    open(storeWith({ accent: "#e0182d" }));
    expect(chip("Accent", "House red \\(current\\)")).toBeTruthy();
  });

  it("picks blanks as several, and offers the picked ones as cloth chips in the palette", () => {
    open();
    expect(within(group("Your blanks")).getByText("Every colour")).toBeTruthy();
    expect(within(group("Accent")).queryByRole("button", { name: /^Violet/ })).toBeNull();
    fireEvent.click(chip("Every blank colour", "Violet"));
    fireEvent.click(chip("Every blank colour", "Ivory"));
    expect(within(group("Your blanks")).getAllByRole("button")).toHaveLength(2);
    expect(chip("Accent", "Violet")).toBeTruthy();
    expect(chip("Also prints in", "Ivory")).toBeTruthy();
    fireEvent.click(chip("Your blanks", "Violet"));
    expect(within(group("Accent")).queryByRole("button", { name: /^Violet/ })).toBeNull();
  });

  it("splits the mark's spots into out loud and quiet", () => {
    open();
    const loud = within(group("Out loud"))
      .getAllByRole("button")
      .map((b) => b.textContent);
    const quiet = within(group("Quiet"))
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(loud).toEqual(["Front", "Back", "Front (stitched)"]);
    expect(quiet).toEqual(["Left sleeve", "Inside label", "Left chest (stitched)"]);
  });

  it("offers only the fronts that are drawn, and the awning only on the corner store", () => {
    open();
    const fronts = within(group("Store front")).getAllByRole("radio");
    expect(fronts.map((f) => f.getAttribute("value"))).toEqual(
      STORE_FRONTS.filter((id) => FRONT_VIEWS[id]),
    );
    expect(screen.queryByRole("group", { name: "Awning" })).toBeNull();
    fireEvent.click(within(group("Store front")).getByRole("radio", { name: /Corner store/ }));
    expect(group("Awning")).toBeTruthy();
  });

  it("saves exactly the look and the seven kit fields", async () => {
    open(storeWith({}, { garmentColors: ["live-only"] }));
    fireEvent.click(chip("Every blank colour", "Black"));
    fireEvent.click(chip("Quiet", "Left sleeve"));
    fireEvent.change(screen.getByLabelText("Tagline"), { target: { value: "Late, never sorry." } });
    const word = screen.getByLabelText("A word we never say");
    fireEvent.change(word, { target: { value: "hustle" } });
    fireEvent.keyDown(word, { key: "Enter" });
    fireEvent.click(within(group("Body face")).getByRole("radio", { name: /Serif/ }));
    api.saveMyKit.mockResolvedValue({ look: DEFAULT_LOOK, kit: storeWith().kit, kitSaved: true });
    const sent = await save();
    expect(Object.keys(sent).sort()).toEqual(["kit", "look"]);
    expect(sent.kit).toEqual({
      extra: [],
      // A pick the choices can't show right now is kept, not dropped.
      garmentColors: ["live-only", "black"],
      typeBody: "serif",
      tagline: "Late, never sorry.",
      avoidWords: ["hustle"],
      markSpots: ["sleeve_left"],
      front: "poster",
    });
    expect((await screen.findAllByText("Saved. Your store page wears it now.")).length).toBe(2);
  });

  it("removes a word we never say with a tap", () => {
    open(storeWith({}, { voice: { tagline: "", avoidWords: ["boss", "grind"] } }));
    fireEvent.click(screen.getByRole("button", { name: "Remove boss" }));
    expect(screen.queryByRole("button", { name: "Remove boss" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove grind" })).toBeTruthy();
  });

  it("removes only the tapped one of two same words, each its own chip", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    open(storeWith({}, { voice: { tagline: "", avoidWords: ["boss", "boss"] } }));
    expect(screen.getAllByRole("button", { name: "Remove boss" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Remove boss" })[0]!);
    expect(screen.getAllByRole("button", { name: "Remove boss" })).toHaveLength(1);
    expect(errors.mock.calls.flat().join(" ")).not.toContain("same key");
    errors.mockRestore();
  });

  it("saves a word typed but never added, once, and empties the box", async () => {
    open(storeWith({}, { voice: { tagline: "", avoidWords: ["boss"] } }));
    const word = screen.getByLabelText("A word we never say") as HTMLInputElement;
    expect(word.maxLength).toBe(40);
    fireEvent.change(word, { target: { value: "  grind  " } });
    expect(screen.getByText("(not saved)")).toBeTruthy();
    const kit = { ...storeWith().kit, voice: { tagline: "", avoidWords: ["boss", "grind"] } };
    api.saveMyKit.mockResolvedValue({ look: DEFAULT_LOOK, kit, kitSaved: true });
    expect((await save()).kit.avoidWords).toEqual(["boss", "grind"]);
    await waitFor(() => expect(word.value).toBe(""));
    expect(screen.queryByText("(not saved)")).toBeNull();
    cleanup();
    // One already listed adds nothing, so there is nothing to save.
    open(storeWith({}, { voice: { tagline: "", avoidWords: ["boss"] } }));
    fireEvent.change(screen.getByLabelText("A word we never say"), { target: { value: "BOSS" } });
    expect(
      (screen.getByRole("button", { name: "Save the brand" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("keeps a saved blank the fallback list lacks as a chip by its code, to drop", async () => {
    // The printer timed out, so the choices are the house list; "neon-plaid" isn't on it.
    open(storeWith({}, { garmentColors: ["neon-plaid", "black"] }));
    const away = group("Not in the printer's list right now");
    const plaid = within(away).getByRole("button", { name: "neon plaid" });
    expect(plaid.getAttribute("aria-pressed")).toBe("true");
    expect(within(group("Your blanks")).queryByText("Every colour")).toBeNull();
    fireEvent.click(plaid);
    expect(screen.queryByRole("group", { name: "Not in the printer's list right now" })).toBeNull();
    expect((await save()).kit.garmentColors).toEqual(["black"]);
    cleanup();
    // With only the missing one picked, the section still shows it, not "Every colour".
    open(storeWith({}, { garmentColors: ["neon-plaid"] }));
    expect(within(group("Your blanks")).queryByText("Every colour")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "neon plaid" }));
    expect(within(group("Your blanks")).getByText("Every colour")).toBeTruthy();
  });

  it("counts only the blanks not picked yet behind Show all", () => {
    open(storeWith({}, { garmentColors: ["black"] }));
    expect(screen.getByRole("button", { name: "Show all 2" })).toBeTruthy();
    fireEvent.click(chip("Every blank colour", "Ivory"));
    expect(screen.getByRole("button", { name: "Show all 1" })).toBeTruthy();
  });

  it("lights one chip when an ink and a blank share a colour", () => {
    const twin = { code: "gold-tee", name: "Gold heather", hex: "#d4a017" };
    open(
      storeWith(
        { accent: "#d4a017" },
        {
          garmentColors: ["gold-tee"],
          palette: { ...DEFAULT_KIT.palette, extra: [{ name: "Gold", hex: "#d4a017" }] },
        },
        { choices: { ...choices, garments: [...choices.garments, twin] } },
      ),
    );
    const pressed = (groupName: string) =>
      within(group(groupName))
        .getAllByRole("button", { pressed: true })
        .map((b) => b.textContent);
    expect(pressed("Accent")).toEqual(["Gold"]);
    expect(pressed("Also prints in")).toEqual(["Gold"]);
    fireEvent.click(chip("Accent", "Gold heather"));
    expect(pressed("Accent")).toEqual(["Gold heather"]);
    fireEvent.click(chip("Also prints in", "Gold heather"));
    expect(pressed("Also prints in")).toEqual(["Gold heather"]);
    fireEvent.click(chip("Also prints in", "Gold heather"));
    expect(within(group("Also prints in")).queryAllByRole("button", { pressed: true })).toEqual([]);
  });

  it("says to reload when the rest of the brand was saved somewhere newer", async () => {
    open();
    fireEvent.click(chip("Accent", "Gold"));
    api.saveMyKit.mockResolvedValue({ look: DEFAULT_LOOK, kit: storeWith().kit, kitSaved: false });
    await save();
    expect(
      (
        await screen.findAllByText(
          "Your look saved. The rest of your brand was changed somewhere newer; reload to see it.",
        )
      ).length,
    ).toBe(2);
  });

  it("leaves room inside the app's root, under the bar, only while something is unsaved", () => {
    const { container } = open();
    const room = () => document.body.querySelector<HTMLElement>("[data-save-bar-room]");
    const bar = () => screen.getByRole("button", { name: "Save the brand" }).parentElement!;
    expect(room()).toBeNull();
    expect(bar().className).toContain("max-lg:hidden");
    fireEvent.click(chip("Accent", "Gold"));
    // Never body's own child, where it would paint over the fixed bar and take its taps.
    expect(room()?.parentElement).toBe(container);
    expect(room()?.className).toContain("pointer-events-none");
    expect(bar().className).not.toContain("max-lg:hidden");
    fireEvent.click(screen.getByRole("button", { name: "Undo changes" }));
    expect(room()).toBeNull();
    expect(bar().className).toContain("max-lg:hidden");
  });

  it("locks the whole sheet while a save is out, so nothing typed meanwhile is lost", async () => {
    open();
    fireEvent.change(screen.getByLabelText("Tagline"), { target: { value: "First." } });
    let answer: (value: unknown) => void = () => undefined;
    api.saveMyKit.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await save();
    const sheet = screen.getByRole("group", { name: "Brand sheet" }) as HTMLFieldSetElement;
    expect(sheet.disabled).toBe(true);
    expect(sheet.contains(screen.getByLabelText("Tagline"))).toBe(true);
    expect(sheet.contains(screen.getByLabelText("Banner line"))).toBe(true);
    expect(sheet.contains(chip("Accent", "Gold"))).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Undo changes" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    const kit = { ...storeWith().kit, voice: { tagline: "First.", avoidWords: [] } };
    answer({ look: DEFAULT_LOOK, kit, kitSaved: true });
    await waitFor(() => expect(sheet.disabled).toBe(false));
    expect((screen.getByLabelText("Tagline") as HTMLInputElement).value).toBe("First.");
  });

  it("drops the last save's word at the next edit", async () => {
    open();
    fireEvent.click(chip("Accent", "Gold"));
    const look = { ...DEFAULT_LOOK, accent: "#d4a017" };
    api.saveMyKit.mockResolvedValue({ look, kit: storeWith(look).kit, kitSaved: true });
    await save();
    expect((await screen.findAllByText("Saved. Your store page wears it now.")).length).toBe(2);
    expect(screen.queryByRole("button", { name: "Undo changes" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Banner line"), { target: { value: "Again." } });
    expect(screen.queryByText("Saved. Your store page wears it now.")).toBeNull();
  });

  it("asks before leaving only while something is unsaved", () => {
    open();
    expect(blocker.opts?.disabled).toBe(true);
    expect(blocker.opts?.enableBeforeUnload).toBe(false);
    fireEvent.change(screen.getByLabelText("Tagline"), { target: { value: "Unsaved." } });
    expect(blocker.opts?.disabled).toBe(false);
    expect(blocker.opts?.enableBeforeUnload).toBe(true);
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    expect(blocker.opts?.shouldBlockFn()).toBe(true);
    confirm.mockReturnValueOnce(true);
    expect(blocker.opts?.shouldBlockFn()).toBe(false);
    expect(confirm).toHaveBeenCalledWith("Leave without saving? Your brand changes will be lost.");
    vi.unstubAllGlobals();
  });

  it("previews the real store front, compact, and follows every pick before saving", () => {
    open();
    expect(lastFront().compact).toBe(true);
    expect(lastFront().action).toBeNull();
    expect(lastFront().maker.isMe).toBe(false);
    fireEvent.click(within(group("Ground")).getByRole("radio", { name: /Olive/ }));
    expect(lastFront().face.ground).toBe("#33361f");
    fireEvent.click(chip("Accent", "Gold"));
    expect(lastFront().face.accent).toBe("#d4a017");
    fireEvent.click(within(group("Headline face")).getByRole("radio", { name: /Typewriter/ }));
    fireEvent.click(within(group("Body face")).getByRole("radio", { name: /Serif/ }));
    expect([lastFront().face.display, lastFront().face.body]).toEqual(["mono", "serif"]);
    fireEvent.change(screen.getByLabelText("Tagline"), { target: { value: "Church clothes." } });
    expect(lastFront().face.tagline).toBe("Church clothes.");
    fireEvent.click(within(group("Store front")).getByRole("radio", { name: /Corner store/ }));
    expect(lastFront().face.front).toBe("corner");
    expect(screen.getByText("(not saved)")).toBeTruthy();
  });
});

describe("the Claude meter on describe your store", () => {
  it("shows the meter and drops the asks-left words when the answer carries a day", async () => {
    open();
    api.describeMyStore.mockResolvedValue({
      ok: true,
      look: DEFAULT_LOOK,
      textLeft: 4,
      claudeDay: { spentUsd: 3.4, ofUsd: 15, resetsAt: "2099-01-01T00:00:00.000Z" },
    });
    fireEvent.change(screen.getByLabelText("Describe your store"), { target: { value: "dark and quiet" } });
    fireEvent.click(screen.getByRole("button", { name: "Style it for me" }));
    expect(await screen.findByRole("meter")).toBeTruthy();
    expect(screen.queryByText(/AI asks left today/)).toBeNull();
    expect(screen.getByText(/Here's Claude's take/)).toBeTruthy();
  });

  it("keeps the asks-left words when the answer has no day", async () => {
    open();
    api.describeMyStore.mockResolvedValue({ ok: true, look: DEFAULT_LOOK, textLeft: 4 });
    fireEvent.change(screen.getByLabelText("Describe your store"), { target: { value: "dark and quiet" } });
    fireEvent.click(screen.getByRole("button", { name: "Style it for me" }));
    expect(await screen.findByText(/4 AI asks left today/)).toBeTruthy();
    expect(screen.queryByRole("meter")).toBeNull();
  });
});

describe("a house store's brand sheet", () => {
  const house = () =>
    storeWith({ banner: "Old line" }, CHEY_KIT as unknown as BrandKit, {
      kitLocked: "house",
      kind: "house",
    });

  it("shows sections 02 to 08 from the file, read-only, and still saves its look", async () => {
    open(house());
    expect(screen.getAllByText("This brand's kit ships with the site.").length).toBeGreaterThan(0);
    expect((chip("Accent", "House red \\(current\\)") as HTMLButtonElement).disabled).toBe(true);
    expect((within(group("Ground")).getAllByRole("radio")[0] as HTMLInputElement).disabled).toBe(
      true,
    );
    expect((screen.getByLabelText("Tagline") as HTMLInputElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Style it for me" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/the mark$/).closest("label")?.hidden).toBe(true);
    expect(lastFront().face.accent).toBe(CHEY_KIT.palette.accent);
    const banner = screen.getByLabelText("Banner line") as HTMLInputElement;
    expect(banner.disabled).toBe(false);
    fireEvent.change(banner, { target: { value: "New line" } });
    api.saveMyKit.mockResolvedValue({
      look: { ...DEFAULT_LOOK, banner: "New line" },
      kit: CHEY_KIT,
      kitSaved: false,
    });
    const sent = await save();
    expect(sent.look.banner).toBe("New line");
    // kitSaved is false for a house shop too; that isn't news to its designer.
    expect((await screen.findAllByText("Saved. Your store page wears it now.")).length).toBe(2);
  });

  it("says a kit saved by newer code needs a reload", () => {
    open(storeWith({}, {}, { kitLocked: "newer" }));
    expect(
      screen.getAllByText("Saved by a newer version of the site. Reload.").length,
    ).toBeGreaterThan(0);
  });
});
