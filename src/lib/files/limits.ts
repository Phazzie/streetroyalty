/**
 * Plain numbers and switches for stored files. Safe to import anywhere, the browser included.
 */

/** A print file stays at least this long after it is made, and this long after the sweep marks it. */
export const PRINT_GRACE_HOURS = 24;

/**
 * Off: the daily sweep only marks files nothing names and reports what it would remove. The
 * shop reads one production report first; turning this on is its own one-line change.
 */
export const SWEEP_REMOVES = false;
