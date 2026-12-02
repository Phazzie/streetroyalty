import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The fitting room with the paid call, the lab and the canvas stood in for.
 * What is real here: the component, its wording and the rule that nothing is
 * spent until the visitor says yes. The real request is checked in a browser.
 */

const FACE = "data:image/jpeg;base64,face";
const MOCKUP = "data:image/jpeg;base64,mockup";
const PICTURE = "data:image/jpeg;base64,picture";

const mocks = vi.hoisted(() => ({
  generateLook: vi.fn(),
  tryOnStatus: vi.fn(),
  tryOnFaces: vi.fn(),
  mockupReference: vi.fn(),
  session: { user: { id: "ada" } as { id: string } | null, isPending: false },
}));

vi.mock("@/lib/lab-api", () => ({ generateLook: mocks.generateLook }));
vi.mock("@/lib/tryon/api", () => ({ tryOnStatus: mocks.tryOnStatus }));
vi.mock("@/lib/tryon/faces", () => ({
  labReady: () => Promise.resolve(),
  tryOnFaces: mocks.tryOnFaces,
}));
vi.mock("@/lib/tryon/reference", () => ({ mockupReference: mocks.mockupReference }));
// A real little store, so locking a face re-renders the room the way the lab store does.
vi.mock("@/lib/store", async () => {
  const { create } = await import("zustand");
  type Ref = { id: string; dataUrl: string; createdAt?: number };
  type Lab = {
    ready: boolean;
    refs: Ref[];
    status: string;
    setRef: (ref: Ref) => void;
    lockIn: () => Promise<boolean>;
    forgetFace: () => void;
  };
  const useLab = create<Lab>((set, get) => ({
    ready: true,
    refs: [],
    status: "",
    setRef: (ref) => set({ refs: [...get().refs.filter((item) => item.id !== ref.id), ref] }),
    lockIn: vi.fn(() => Promise.resolve(true)),
    forgetFace: () => set({ refs: [] }),
  }));
  return { useLab };
});
// Phone photos are drawn smaller on a canvas in the browser. Here they pass straight through.
vi.mock("@/lib/images", () => ({
  compressDataUrl: (dataUrl: string) => Promise.resolve(dataUrl),
  readFileAsDataUrl: (file: File) => Promise.resolve(`data:image/jpeg;base64,${file.name}`),
  frameToDataUrl: () => null,
}));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => mocks.session,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const { TryOn } = await import("@/components/rack/try-on");
const { useLab } = await import("@/lib/store");

const THREE_FACES = [
  { id: "front", dataUrl: FACE },
  { id: "side", dataUrl: "data:image/jpeg;base64,side" },
  { id: "threequarter", dataUrl: "data:image/jpeg;base64,half" },
] as const;

/** Uploads one photo per name into the open face lock, waiting until each shows in its slot. */
async function addPhotos(names: string[]) {
  const input = screen.getByTestId("face-photo");
  for (const name of names) {
    fireEvent.change(input, { target: { files: [new File(["x"], name, { type: "image/jpeg" })] } });
    await waitFor(() =>
      expect(document.querySelector(`img[src="data:image/jpeg;base64,${name}"]`)).not.toBeNull(),
    );
  }
}

function setFaces(refs: readonly { id: string; dataUrl: string }[]) {
  useLab.setState({ ready: true, refs: refs.map((ref) => ({ ...ref })) as never });
}

const PIECE = {
  slug: "royal-blue-crown-tee",
  title: "Royal blue crown tee",
  mockupUrl: MOCKUP,
  productType: "T-shirt",
  colorName: "Royal",
  placement: "front",
};

async function room() {
  render(<TryOn {...PIECE} />);
  await waitFor(() => expect(mocks.tryOnStatus).toHaveBeenCalled());
}

async function sayYes() {
  fireEvent.click(await screen.findByRole("button", { name: /^See it on/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Yes, make it" }));
}

beforeEach(() => {
  setFaces([]);
  mocks.session = { user: { id: "ada" }, isPending: false };
  mocks.tryOnStatus.mockResolvedValue({ on: true, perDay: 30 });
  mocks.tryOnFaces.mockResolvedValue({ images: [FACE], yours: false });
  mocks.mockupReference.mockResolvedValue(MOCKUP);
  mocks.generateLook.mockResolvedValue({ ok: true, image: PICTURE, prompt: "p" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the fitting room", () => {
  it("asks a signed-out visitor to sign in and spends nothing", async () => {
    mocks.session = { user: null, isPending: false };
    await room();

    expect(await screen.findByRole("link", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    expect(screen.queryByRole("button", { name: /See it on/ })).toBeNull();
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });

  it("says it is switched off when there is no key, and offers nothing to tap", async () => {
    mocks.tryOnStatus.mockResolvedValue({ on: false, perDay: 30 });
    await room();

    expect(await screen.findByText("Try-on is switched off for now.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });

  it("still lets a saved face be forgotten while try-on is switched off", async () => {
    mocks.tryOnStatus.mockResolvedValue({ on: false, perDay: 30 });
    setFaces([
      { id: "front", dataUrl: FACE },
      { id: "side", dataUrl: FACE },
      { id: "threequarter", dataUrl: FACE },
    ]);
    await room();

    expect(await screen.findByText("Try-on is switched off for now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Forget my face" }));
    expect(useLab.getState().refs).toEqual([]);
    expect(await screen.findByText("Your face photos are gone from this phone.")).toBeTruthy();
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });

  it("still lets a saved face be forgotten while signed out", async () => {
    mocks.session = { user: null, isPending: false };
    setFaces([{ id: "front", dataUrl: FACE }]);
    await room();

    fireEvent.click(await screen.findByRole("button", { name: "Forget my face" }));
    expect(useLab.getState().refs).toEqual([]);
  });

  it("asks before it spends, and spends nothing on a no", async () => {
    await room();

    fireEvent.click(await screen.findByRole("button", { name: "See it on the house model" }));
    expect(
      await screen.findByText(
        "This makes one generated picture, and pictures cost money. Each account gets 30 generated pictures a day.",
      ),
    ).toBeTruthy();
    expect(mocks.generateLook).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(await screen.findByRole("button", { name: "See it on the house model" })).toBeTruthy();
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });

  it("sends one look with the face first and the mockup as the clothing", async () => {
    await room();
    await sayYes();

    await waitFor(() => expect(mocks.generateLook).toHaveBeenCalledTimes(1));
    expect(mocks.generateLook).toHaveBeenCalledWith({
      data: {
        mode: "look",
        spoken:
          "the exact royal t-shirt shown in the clothing reference, with the same print in the same place on the front, same colours and same size, plain black trousers and white sneakers",
        characterImages: [FACE],
        clothingImages: [MOCKUP],
      },
    });
  });

  it("labels what comes back as generated, and names the house model", async () => {
    await room();
    await sayYes();

    const picture = await screen.findByAltText(
      "Royal blue crown tee, worn by the house model. A generated picture.",
    );
    expect(picture.getAttribute("src")).toBe(PICTURE);
    expect(screen.getByText("Generated picture")).toBeTruthy();
    expect(screen.getByText(/Not a photo and not a print proof\./)).toBeTruthy();
    expect(screen.getByText("That is the house model.")).toBeTruthy();
    // The lab that locked faces is gone, so nothing sends the visitor there.
    expect(screen.queryByRole("link", { name: /lock your face/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Use my face" })).toBeTruthy();
  });

  it("offers the house model and a way to use your own face when none is saved", async () => {
    await room();

    expect(
      await screen.findByText(
        "The mirror shows the house model. Add your face to see pieces on you.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "See it on the house model" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use my face" })).toBeTruthy();
  });

  it("is still the house model with only one of the three photos in", async () => {
    setFaces([{ id: "front", dataUrl: FACE }]);
    await room();

    expect(await screen.findByRole("button", { name: "See it on the house model" })).toBeTruthy();
  });

  it("locks a face from three uploads, then says it is you, and spends nothing doing it", async () => {
    await room();
    fireEvent.click(await screen.findByRole("button", { name: "Use my face" }));

    expect(screen.getByRole("group", { name: "Your face" })).toBeTruthy();
    const use = screen.getByRole("button", { name: "Use these photos" }) as HTMLButtonElement;
    expect(use.disabled).toBe(true);
    expect(screen.getByText("0 of 3. Still need Front, Side, Half turn.")).toBeTruthy();

    await addPhotos(["front", "side", "half"]);
    expect(await screen.findByText("All three are in.")).toBeTruthy();
    // Held on the page until the visitor says to use them.
    expect(useLab.getState().refs).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Use these photos" }));
    expect(useLab.getState().lockIn).toHaveBeenCalledTimes(1);
    expect(
      useLab
        .getState()
        .refs.map((ref) => ref.id)
        .sort(),
    ).toEqual(["front", "side", "threequarter"]);
    expect(
      await screen.findByText("Your face is saved on this phone, so the mirror shows you."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "See it on you" })).toBeTruthy();
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });

  it("keeps the photos on the page and says so when the phone refuses to save them", async () => {
    vi.mocked(useLab.getState().lockIn).mockResolvedValueOnce(false);
    await room();
    fireEvent.click(await screen.findByRole("button", { name: "Use my face" }));
    await addPhotos(["front", "side", "half"]);

    fireEvent.click(screen.getByRole("button", { name: "Use these photos" }));

    expect(
      await screen.findByText("The photos didn't save on this phone. Try again."),
    ).toBeTruthy();
    // Still open, nothing claimed: the room doesn't say it's you, and the store holds no half face.
    expect(screen.getByRole("group", { name: "Your face" })).toBeTruthy();
    expect(useLab.getState().refs).toEqual([]);
    expect(
      screen.queryByText("Your face is saved on this phone, so the mirror shows you."),
    ).toBeNull();
  });

  it("saves nothing when the visitor stops part way with Not now", async () => {
    await room();
    fireEvent.click(await screen.findByRole("button", { name: "Use my face" }));
    await addPhotos(["front", "side"]);

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(useLab.getState().refs).toEqual([]);
    expect(await screen.findByRole("button", { name: "See it on the house model" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Forget my face" })).toBeNull();
  });

  it("keeps the saved face when changing photos is called off", async () => {
    setFaces(THREE_FACES);
    await room();
    fireEvent.click(await screen.findByRole("button", { name: "Change my photos" }));
    expect(await screen.findByText("All three are in.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Front, photo added" }));
    await addPhotos(["new-front"]);

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(useLab.getState().refs.find((ref) => ref.id === "front")?.dataUrl).toBe(FACE);
  });

  it("lets unfinished photos from before be forgotten", async () => {
    setFaces([{ id: "front", dataUrl: FACE }]);
    await room();

    expect(await screen.findByRole("button", { name: "See it on the house model" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change my photos" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Forget my face" }));
    expect(useLab.getState().refs).toEqual([]);
    expect(screen.queryByRole("button", { name: "Forget my face" })).toBeNull();
  });

  it("refuses a file that is not a photo", async () => {
    await room();
    fireEvent.click(await screen.findByRole("button", { name: "Use my face" }));
    fireEvent.change(screen.getByTestId("face-photo"), {
      target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] },
    });

    expect(await screen.findByText("That file isn't a photo. Choose a picture.")).toBeTruthy();
    expect(useLab.getState().refs).toEqual([]);
  });

  it("can forget a saved face and go back to the house model", async () => {
    setFaces(THREE_FACES);
    await room();

    fireEvent.click(await screen.findByRole("button", { name: "Forget my face" }));
    expect(await screen.findByRole("button", { name: "See it on the house model" })).toBeTruthy();
    expect(screen.getByText("Your face photos are gone from this phone.")).toBeTruthy();
  });

  it("says it is you when a face was saved on this device", async () => {
    setFaces(THREE_FACES);
    mocks.tryOnFaces.mockResolvedValue({ images: [FACE], yours: true });
    await room();

    expect(
      await screen.findByText("Your face is saved on this phone, so the mirror shows you."),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See it on you" }));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, make it" }));

    expect(await screen.findByText("That is you in it.")).toBeTruthy();
  });

  it("asks again before a second picture", async () => {
    await room();
    await sayYes();

    fireEvent.click(await screen.findByRole("button", { name: "Try it again" }));
    expect(await screen.findByRole("button", { name: "Yes, make it" })).toBeTruthy();
    expect(mocks.generateLook).toHaveBeenCalledTimes(1);
  });

  it("warns that the print will be missing when the mockup cannot be read", async () => {
    mocks.mockupReference.mockResolvedValue(null);
    await room();

    fireEvent.click(await screen.findByRole("button", { name: /^See it on/ }));
    expect(await screen.findByText(/shows the cut and colour only/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes, make it" }));

    await waitFor(() => expect(mocks.generateLook).toHaveBeenCalledTimes(1));
    const sent = mocks.generateLook.mock.calls[0]?.[0] as {
      data: { clothingImages: string[]; spoken: string };
    };
    expect(sent.data.clothingImages).toEqual([]);
    expect(sent.data.spoken).toBe(
      "a plain royal t-shirt with no print, plain black trousers and white sneakers",
    );
  });

  it("closes the room when the paid call says there is no key", async () => {
    mocks.generateLook.mockResolvedValue({ ok: false, kind: "unavailable" });
    await room();
    await sayYes();

    expect(await screen.findByText("Try-on is switched off for now.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says the day is used up at the cap, and stops offering", async () => {
    mocks.generateLook.mockResolvedValue({ ok: false, kind: "limit" });
    await room();
    await sayYes();

    expect(
      await screen.findByText(
        "That is today's pictures used up. The fitting room opens again tomorrow.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers another go when a picture is turned down", async () => {
    mocks.generateLook.mockResolvedValue({ ok: false, kind: "missed" });
    await room();
    await sayYes();

    expect(await screen.findByText(/That one did not come out\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "See it on the house model" })).toBeTruthy();
  });

  it("says so when the server cannot be reached", async () => {
    mocks.generateLook.mockRejectedValue(new TypeError("Failed to fetch"));
    await room();
    await sayYes();

    expect(await screen.findByText(/The fitting room could not be reached\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "See it on the house model" })).toBeTruthy();
  });

  it("makes no call when there is nobody to dress", async () => {
    mocks.tryOnFaces.mockResolvedValue({ images: [], yours: false });
    await room();
    await sayYes();

    expect(await screen.findByText(/That one did not come out\./)).toBeTruthy();
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });
});
