/** The face photos a visitor can save for try-on. "extra" was an optional fourth from the old lab. */
export type Slot = "front" | "side" | "threequarter" | "extra";

export const SLOTS: Slot[] = ["front", "side", "threequarter", "extra"];

/** The three photos that make a locked face. */
export const REQUIRED_SLOTS: Slot[] = ["front", "side", "threequarter"];

export type CharacterRef = {
  id: Slot;
  dataUrl: string;
  createdAt: number;
};
