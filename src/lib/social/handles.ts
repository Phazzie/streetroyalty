/**
 * Rules for a maker's handle, display name and bio. Pure, so the browser can run the
 * same checks the server enforces.
 */

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;
export const NAME_MIN = 2;
export const NAME_MAX = 40;
export const BIO_MAX = 160;

/** Words that would read as the house speaking, or collide with a page. */
export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  "admin",
  "administrator",
  "me",
  "api",
  "studio",
  "shop",
  "rack",
  "lab",
  "street",
  "royalty",
  "streetroyalty",
  "street_royalty",
  "chey",
  "cheysociety",
  "chey_society",
  "support",
  "help",
  "login",
  "logout",
  "signin",
  "signup",
  "cart",
  "bag",
  "order",
  "orders",
  "checkout",
  "battle",
  "battles",
  "maker",
  "makers",
  "account",
  "settings",
  "auth",
  "about",
  "drop",
  "drops",
  "crown",
  "crowns",
  "episodes",
  "official",
  "staff",
  "mod",
  "moderator",
  "owner",
  "team",
  "system",
  "root",
  "null",
  "undefined",
  "terms",
  "privacy",
  "home",
  "new",
  "edit",
  "www",
]);

export type Checked = { ok: true; value: string } | { ok: false; error: string };

/** Lower case, no leading @, no outer spaces. Says nothing about whether it is allowed. */
export function normalizeHandle(raw: string): string {
  return String(raw ?? "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
}

/**
 * A handle as it reads on screen, so two handles that pass for each other share one:
 * lower case, no underscores, digits read as the letters they look like, i read as l, then
 * rn read as m and vv as w. `adm1n`, `ADMIN` and `admln` all give `admln`; `t_rizzy`,
 * `tr1zzy` and `trizzy_` all give `trlzzy`.
 *
 * The database computes the same thing in a stored column (migrations/0036_handle_holds.sql).
 * Change one, change both: a test pins them together.
 */
export function handleSkeleton(handle: string): string {
  const swaps: Record<string, string> = {
    "0": "o",
    "1": "l",
    "2": "z",
    "3": "e",
    "4": "a",
    "5": "s",
    "6": "b",
    "7": "t",
    "8": "b",
    "9": "g",
    i: "l",
  };
  return [...String(handle ?? "").toLowerCase()]
    .filter((letter) => letter !== "_")
    .map((letter) => swaps[letter] ?? letter)
    .join("")
    .replaceAll("rn", "m")
    .replaceAll("vv", "w");
}

const RESERVED_SKELETONS: ReadonlySet<string> = new Set(
  [...RESERVED_HANDLES].map((word) => handleSkeleton(word)),
);

/** A kept-back word, or anything that reads like one: `Admin`, `adm1n`, `0wner`, `r00t`. */
export function isReservedHandle(handle: string): boolean {
  return RESERVED_SKELETONS.has(handleSkeleton(normalizeHandle(handle)));
}

/**
 * Only the shape of a handle: length and letters. For looking one up, so a handle made
 * before today's rules still finds its maker.
 */
export function handleShape(raw: string): Checked {
  const handle = normalizeHandle(raw);
  if (handle.length < HANDLE_MIN)
    return { ok: false, error: `A handle needs at least ${HANDLE_MIN} characters.` };
  if (handle.length > HANDLE_MAX)
    return { ok: false, error: `A handle can be ${HANDLE_MAX} characters at most.` };
  if (!/^[a-z0-9_]+$/.test(handle))
    return { ok: false, error: "Use letters, numbers and underscores only." };
  return { ok: true, value: handle };
}

/** A handle someone typed. */
export function checkHandle(raw: string): Checked {
  const shaped = handleShape(raw);
  if (!shaped.ok) return shaped;
  if (isReservedHandle(shaped.value) || isHouseName(shaped.value))
    return { ok: false, error: "That handle is kept back. Try another." };
  return shaped;
}

/**
 * A starting handle from whatever name the account has. Always the right shape
 * (3 to 20 of a-z, 0-9, underscore). It can still be reserved or taken, which is
 * what `handleCandidate` is for.
 */
export function handleFromName(name: string): string {
  const base = String(name ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, HANDLE_MAX)
    .replace(/_+$/g, "");
  if (base.length === 0) return "maker";
  if (base.length < HANDLE_MIN) return `${base}_maker`;
  return base;
}

/** The base on the first try, then the base with 2, 3, 4 and so on, kept inside the limit. */
export function handleCandidate(base: string, attempt: number): string {
  if (attempt <= 0) return base;
  const digits = String(attempt + 1);
  return `${base.slice(0, HANDLE_MAX - digits.length)}${digits}`;
}

function singleLine(raw: string): string {
  return (
    String(raw ?? "")
      // Control characters, line breaks included, become spaces: a bio is one plain line.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      // Blank fillers, and the marks that flip the reading direction, are dropped: they
      // make empty-looking names and can scramble the words around them.
      .replace(
        /[\u00ad\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\u3164\ufeff\uffa0]/g,
        "",
      )
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** Names that would read as the house, or its staff, speaking. */
const HOUSE_NAMES: ReadonlySet<string> = new Set([
  "admin",
  "administrator",
  "official",
  "staff",
  "support",
  "moderator",
]);

/** Lower case letters and digits only, with marks and separators dropped. */
function houseFlat(text: string): string {
  return String(text ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/** Marks that stand in for an l (or an i, which reads as l) in a name: | ! ¡ ı ł Ł ǀ. */
const L_STAND_INS = /[|!¡ıłŁǀ]/g;

/** Cyrillic and Greek letters that look like Latin ones, mapped to the Latin letter they pass for. */
const LOOK_ALIKES: Record<string, string> = {
  а: "a",
  в: "b",
  е: "e",
  к: "k",
  м: "m",
  н: "h",
  о: "o",
  р: "p",
  с: "c",
  т: "t",
  у: "y",
  х: "x",
  і: "i",
  ј: "j",
  ѕ: "s",
  ԁ: "d",
  ӏ: "l",
  ԛ: "q",
  ԝ: "w",
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "P",
  С: "C",
  Т: "T",
  У: "Y",
  Х: "X",
  І: "I",
  Ј: "J",
  Ѕ: "S",
  Ԁ: "D",
  Ӏ: "l",
  Ԛ: "Q",
  Ԝ: "W",
  α: "a",
  β: "b",
  ε: "e",
  ι: "i",
  κ: "k",
  ν: "v",
  ο: "o",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  Α: "A",
  Β: "B",
  Ε: "E",
  Ζ: "Z",
  Η: "H",
  Ι: "I",
  Κ: "K",
  Μ: "M",
  Ν: "N",
  Ο: "O",
  Ρ: "P",
  Τ: "T",
  Υ: "Y",
  Χ: "X",
};

/**
 * What a name looks like on screen, in plain Latin letters. Fullwidth letters fold to
 * normal ones and look-alike Cyrillic or Greek letters to their Latin twins. Only used
 * to spot a name passing for the house; real Cyrillic or Greek names are still allowed.
 */
export function asItLooks(name: string): string {
  return [...name.normalize("NFKC")].map((letter) => LOOK_ALIKES[letter] ?? letter).join("");
}

const HOUSE_SKELETONS: ReadonlySet<string> = new Set(
  [...HOUSE_NAMES].map((word) => handleSkeleton(word)),
);
const STREET_ROYALTY = handleSkeleton("streetroyalty");
const CHEY_SOCIETY = handleSkeleton("cheysociety");

/**
 * True when a name or handle would pass for Street Royalty itself or its staff, however
 * it is spaced, cased, numbered or spelled with look-alike digits and marks: "Street Royalty",
 * "str33t_royalty", "Admin 2", "ADM1N", "Officia1", "Adm!n", "Street Roya|ty".
 */
export function isHouseName(name: string): boolean {
  const seen = asItLooks(name);
  // Stand-ins read as l ("Adm!n") and dropped ("Admin!"), each with and without trailing
  // digits ("Admin 2", "Officia1").
  const spellings = [houseFlat(seen.replace(L_STAND_INS, "l")), houseFlat(seen)];
  return spellings
    .flatMap((flat) => [flat, flat.replace(/\d+$/, "")])
    .some((text) => {
      const skeleton = handleSkeleton(text);
      return (
        skeleton.includes(STREET_ROYALTY) ||
        skeleton.includes(CHEY_SOCIETY) ||
        HOUSE_SKELETONS.has(skeleton)
      );
    });
}

export function checkDisplayName(raw: string): Checked {
  const name = singleLine(raw);
  if (name.length < NAME_MIN)
    return { ok: false, error: `A name needs at least ${NAME_MIN} characters.` };
  if (name.length > NAME_MAX)
    return { ok: false, error: `Keep the name to ${NAME_MAX} characters.` };
  // Something a person can read, so a name is never a row of marks or blanks.
  if ((name.match(/[\p{L}\p{N}]/gu) ?? []).length < NAME_MIN)
    return { ok: false, error: `A name needs at least ${NAME_MIN} letters or numbers.` };
  if (isHouseName(name))
    return { ok: false, error: "That name belongs to the house. Pick your own." };
  return { ok: true, value: name };
}

/** Plain text, one line. It is stored as typed and only ever drawn as text. */
export function checkBio(raw: string): Checked {
  const bio = singleLine(raw);
  if (bio.length > BIO_MAX) return { ok: false, error: `Keep the bio to ${BIO_MAX} characters.` };
  return { ok: true, value: bio };
}
