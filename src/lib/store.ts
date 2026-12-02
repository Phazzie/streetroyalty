import { create } from "zustand";
import { copy } from "@/lib/copy";
import { idbGet, idbSet } from "@/lib/idb";
import type { CharacterRef } from "@/lib/types";
import { REQUIRED_SLOTS, SLOTS } from "@/lib/types";

/**
 * The face photos a visitor locked for try-on, kept on this device only.
 *
 * It was the Outfit Lab's store. The name and the "lab" storage key stay so faces saved
 * there still work, and so the studio's art tools keep the same import. Everything else
 * the lab kept (pieces, looks, runway clips) is no longer read, and is dropped from the
 * device the next time a face is saved or forgotten.
 */

type Persisted = { refs: CharacterRef[] };

type LabState = Persisted & {
  /** True once this device's saved face has been read. */
  ready: boolean;
  /** A note for the visitor, such as the phone being full. Empty when there is nothing to say. */
  status: string;
  setRef: (ref: CharacterRef) => void;
  /**
   * Confirms a full set of photos and saves them on this device. Resolves true once they are
   * saved, false when the set is not complete or the device refused the write.
   */
  lockIn: () => Promise<boolean>;
  /** Drops the face photos from this device. Nothing about them lives on a server. */
  forgetFace: () => void;
};

let hydrated = false;
let persistQueue: Promise<void> = Promise.resolve();

/** Queues a write of the face photos. Resolves true once they are on the device, false if not. */
function persist(): Promise<boolean> {
  const data: Persisted = { refs: useLab.getState().refs };
  // The queue never rejects, so each write waits for the one before it.
  const saved = persistQueue
    .then(() => idbSet("lab", data))
    .then(() => true)
    .catch((error: unknown) => {
      const name = error instanceof DOMException ? error.name : "";
      if (name === "QuotaExceededError") useLab.setState({ status: copy.storageFull });
      return false;
    });
  persistQueue = saved.then(() => undefined);
  return saved;
}

function readRefs(value: unknown): CharacterRef[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (ref): ref is CharacterRef =>
      Boolean(ref) &&
      typeof ref === "object" &&
      SLOTS.includes((ref as CharacterRef).id) &&
      typeof (ref as CharacterRef).dataUrl === "string",
  );
}

/** Reads the saved face once per page. Later calls return at once. */
export async function hydrate() {
  if (hydrated) return;
  hydrated = true;
  try {
    const data = await idbGet<Partial<Persisted>>("lab");
    useLab.setState({ refs: readRefs(data?.refs), ready: true, status: "" });
  } catch {
    useLab.setState({ ready: true });
  }
}

export const useLab = create<LabState>((set, get) => ({
  refs: [],
  ready: false,
  status: "",
  setRef: (ref) => {
    set({ refs: [...get().refs.filter((item) => item.id !== ref.id), ref] });
    persist();
  },
  lockIn: () => {
    const ready = REQUIRED_SLOTS.every((slot) => get().refs.some((ref) => ref.id === slot));
    if (!ready) return Promise.resolve(false);
    set({ status: "" });
    return persist();
  },
  forgetFace: () => {
    set({ refs: [], status: "" });
    persist();
  },
}));
