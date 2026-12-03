import type { DesignLayer } from "@/lib/pod/types";
import type { GarmentDesign } from "@/lib/studio/garments";
import type { InkSwap } from "@/lib/studio/ink";

/**
 * The blank a design sits on, as the designer picked it: the piece, its colour and size,
 * an all-over piece's panels, and the lime ink the studio swapped to read on an all-over
 * body (null on any other blank), so undo and redo keep the maker's own ink recoverable.
 */
export type BlankPick = {
  productId: string;
  variantId: string;
  garment: GarmentDesign | null;
  inkSwap: InkSwap | null;
};

export const NO_PICK: BlankPick = { productId: "", variantId: "", garment: null, inkSwap: null };

/**
 * The part of a design that undo and redo bring back: the spot on screen, the art on
 * every spot, and the blank under it (piece, colour, size, panels).
 */
export type Snapshot = {
  placement: string;
  layers: DesignLayer[];
  spotLayers: Record<string, DesignLayer[]>;
  pick?: BlankPick;
};

/**
 * The studio's undo memory. Edits that land close together (a drag, typing) fold into one
 * step: the first change opens a pending step from the last settled design, and the step
 * closes when the edits stop. Plain data with no React, so any layout can drive it.
 */
export type History = {
  undo: Snapshot[];
  redo: Snapshot[];
  /** The design as it last stood. */
  settled: Snapshot | null;
  /** Where an open step started, while edits are still landing. */
  pendingFrom: Snapshot | null;
  /** Set while an undo or redo puts a design back, so that change is not recorded as an edit. */
  restoring: boolean;
  /** Nothing is recorded until the designer has touched the piece, so loading a design is not an edit. */
  armed: boolean;
};

/** How many steps back the studio remembers. */
export const HISTORY_LIMIT = 80;

/** How long edits must stop before they close into one step. */
export const SETTLE_MS = 450;

export function createHistory(): History {
  return { undo: [], redo: [], settled: null, pendingFrom: null, restoring: false, armed: false };
}

/** Closes the open step, if there is one. True when the history changed. */
export function settleHistory(h: History): boolean {
  if (!h.pendingFrom) return false;
  h.undo.push(h.pendingFrom);
  if (h.undo.length > HISTORY_LIMIT) h.undo.shift();
  h.pendingFrom = null;
  h.redo = [];
  return true;
}

/**
 * Takes in the design as it now stands. `opened` is true when this change opened a new
 * step; `wait` is true when the step should close after the edits stop.
 */
export function observeDesign(h: History, now: Snapshot): { opened: boolean; wait: boolean } {
  if (h.restoring) {
    h.restoring = false;
    h.settled = now;
    return { opened: false, wait: false };
  }
  if (!h.armed || !h.settled) {
    h.settled = now;
    return { opened: false, wait: false };
  }
  let opened = false;
  if (!h.pendingFrom) {
    h.pendingFrom = h.settled;
    opened = true;
  }
  h.settled = now;
  return { opened, wait: true };
}

/** The design one step back, or null. Call settleHistory first. */
export function stepBack(h: History): Snapshot | null {
  const target = h.undo.pop();
  if (!target || !h.settled) return null;
  h.redo.push(h.settled);
  h.restoring = true;
  return target;
}

/** The design one step forward again, or null. Call settleHistory first. */
export function stepForward(h: History): Snapshot | null {
  const target = h.redo.pop();
  if (!target || !h.settled) return null;
  h.undo.push(h.settled);
  h.restoring = true;
  return target;
}

export function canUndo(h: History): boolean {
  return h.undo.length > 0 || h.pendingFrom != null;
}

export function canRedo(h: History): boolean {
  return h.redo.length > 0;
}
