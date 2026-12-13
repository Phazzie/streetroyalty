/**
 * Lint rules for colour tokens (ticket 1.2).
 *
 * no-old-tokens: the old colour names lied (lilac, pink and lime were all red, mint was
 * near-black, cyan was bone). They stay in src/styles.css as stand-ins until 1.9; this
 * rule keeps them out of code and `eslint --fix` swaps in the role name.
 *
 * no-raw-hex: no raw colour codes (#hex, rgb(), hsl(), oklch()...) in components.
 *
 * Files that had either before 1.2 are listed in scripts/colour-baseline.json with the
 * exact names and colours they may keep, and how many of each. Anything not on a file's
 * list fails, one more of a listed one fails, and a count higher than the file uses fails
 * too, so the list only shrinks. To clear a file: delete its entry, run `eslint --fix`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BASELINE_FILE = fileURLToPath(new URL("./colour-baseline.json", import.meta.url));

export function readBaseline() {
  return JSON.parse(readFileSync(BASELINE_FILE, "utf8"));
}

/** Old name -> the role token that replaces it. Same value, honest name. */
export const ROLE_FOR = {
  cream: "sunk",
  lilac: "accent-deco",
  pink: "accent-deco",
  lime: "accent-deco",
  mint: "raised",
  pipe: "accent",
  blue: "steel",
  orange: "flare",
  violet: "wine-red",
  cyan: "paper",
  amber: "warn",
  "lilac-soft": "accent-soft",
  "mint-soft": "bone-soft",
};

export const OLD_TOKENS = Object.keys(ROLE_FOR);

// Longer names first so lilac-soft wins over lilac.
const names = [...OLD_TOKENS].sort((a, b) => b.length - a.length).join("|");
const utility = [
  "bg",
  "text-shadow",
  "text",
  "border(?:-[xytrblse])?",
  "outline",
  "ring(?:-offset)?",
  "fill",
  "stroke",
  "from",
  "via",
  "to",
  "decoration",
  "accent",
  "caret",
  "inset-shadow",
  "inset-ring",
  "drop-shadow",
  "shadow",
  "divide",
  "placeholder",
  "mask-(?:[xytrbl]|linear|radial|conic)-(?:from|to)",
].join("|");
// `bg-pink-500` is Tailwind's own palette and `chalky-mint` is a product name, so a match
// needs a utility at a word start and nothing word-like after the name.
const CLASS = new RegExp(`(?<![\\w-])(?:${utility})-(${names})(?![\\w-])`, "g");
const VAR = new RegExp(`--color-(${names})(?![\\w-])`, "g");
const HEX = /(?<![\w&]|url\()#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;
// Only literal channels: rgb(var(--x)) and color-mix() are built from tokens.
const FUNC = /(?<![A-Za-z0-9-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.][^()]*\)/gi;

/** Every string a component can carry a colour in: quotes, JSX attributes, template text. */
function eachString(context, visit) {
  const check = (node) => visit(node, context.sourceCode.getText(node));
  return {
    Literal(node) {
      if (typeof node.value === "string") check(node);
    },
    TemplateElement: check,
  };
}

/** True for strings that end up in an href, where `#fade` is a page anchor. */
function inHref(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (at.type === "JSXAttribute") return at.name.name === "href";
    if (at.type === "Property") return (at.key.name ?? at.key.value) === "href";
    if (!["TemplateLiteral", "JSXExpressionContainer", "ConditionalExpression"].includes(at.type)) {
      return false;
    }
  }
  return false;
}

const baselineSchema = [
  {
    type: "object",
    properties: { baseline: { type: "object" } },
    additionalProperties: false,
  },
];

/**
 * Collects hits keyed by value and, at the end of the file, reports every hit the file's
 * baseline does not cover plus every baseline count the file no longer reaches.
 */
function withBaseline(context, kind, onHit) {
  const file = path
    .relative(context.cwd, path.resolve(context.cwd, context.filename))
    .split(path.sep)
    .join("/");
  const allowed = context.options[0]?.baseline?.[file]?.[kind] ?? {};
  const hits = new Map();
  const loc = (start, end) => ({
    start: context.sourceCode.getLocFromIndex(start),
    end: context.sourceCode.getLocFromIndex(end),
  });
  return {
    add(key, hit) {
      if (!hits.has(key)) hits.set(key, []);
      hits.get(key).push(hit);
    },
    "Program:exit"() {
      for (const [key, list] of hits) {
        const keep = allowed[key] ?? 0;
        for (const hit of list.slice(keep)) onHit(hit, keep, loc(hit.start, hit.end));
      }
      for (const [key, count] of Object.entries(allowed)) {
        const used = hits.get(key)?.length ?? 0;
        if (used < count) {
          context.report({
            loc: { line: 1, column: 0 },
            messageId: "stale",
            data: { key, count: String(count), used: String(used) },
          });
        }
      }
    },
  };
}

const staleMessage =
  "scripts/colour-baseline.json allows {{count}} of `{{key}}` here but the file has {{used}}. Lower the count (delete it at zero).";

const noOldTokens = {
  meta: {
    type: "problem",
    fixable: "code",
    docs: { description: "Use colour role tokens, not the old colour names." },
    messages: {
      old: "`{{old}}` is a deprecated colour name (removed in 1.9). Use `{{role}}`.",
      stale: staleMessage,
    },
    schema: baselineSchema,
  },
  create(context) {
    const base = withBaseline(context, "old", (hit, _keep, loc) =>
      context.report({
        loc,
        messageId: "old",
        data: { old: hit.old, role: ROLE_FOR[hit.old] },
        fix: (fixer) => fixer.replaceTextRange([hit.start, hit.end], ROLE_FOR[hit.old]),
      }),
    );
    return {
      ...eachString(context, (node, text) => {
        for (const pattern of [CLASS, VAR]) {
          for (const match of text.matchAll(pattern)) {
            const old = match[1];
            const end = node.range[0] + match.index + match[0].length;
            base.add(old, { old, start: end - old.length, end });
          }
        }
      }),
      "Program:exit": base["Program:exit"],
    };
  },
};

const noRawHex = {
  meta: {
    type: "problem",
    docs: { description: "No raw colour codes in components." },
    messages: {
      hex: "Raw colour `{{hex}}`. Use a role token from src/styles.css or the brand kit.",
      overBaseline:
        "Raw colour `{{hex}}`: this file may keep {{keep}} of these but no more. Use a role token.",
      stale: staleMessage,
    },
    schema: baselineSchema,
  },
  create(context) {
    const base = withBaseline(context, "hex", (hit, keep, loc) =>
      context.report({
        loc,
        messageId: keep ? "overBaseline" : "hex",
        data: { hex: hit.text, keep: String(keep) },
      }),
    );
    return {
      ...eachString(context, (node, text) => {
        if (inHref(node)) return;
        for (const pattern of [HEX, FUNC]) {
          for (const match of text.matchAll(pattern)) {
            const start = node.range[0] + match.index;
            const key = match[0].toLowerCase().replace(/\s+/g, " ");
            base.add(key, { text: match[0], start, end: start + match[0].length });
          }
        }
      }),
      "Program:exit": base["Program:exit"],
    };
  },
};

export default { rules: { "no-old-tokens": noOldTokens, "no-raw-hex": noRawHex } };
