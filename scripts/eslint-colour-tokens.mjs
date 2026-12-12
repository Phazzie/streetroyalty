/**
 * Lint rules for colour tokens (ticket 1.2).
 *
 * no-old-tokens: the old colour names lied (lilac, pink and lime were all red, mint was
 * near-black, cyan was bone). They stay in src/styles.css as stand-ins until 1.9; this
 * rule keeps them out of code and `eslint --fix` swaps in the role name.
 *
 * no-raw-hex: no new raw colour codes in components. A file that already had some gets a
 * baseline count; going over it fails.
 */
import path from "node:path";

/** Old name -> the role token that replaces it. Same value, honest name. */
export const ROLE_FOR = {
  "lilac-soft": "accent-soft",
  "mint-soft": "bone-soft",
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
};

export const OLD_TOKENS = Object.keys(ROLE_FOR);

// Longer names first so lilac-soft wins over lilac.
const names = OLD_TOKENS.join("|");
const utility =
  "bg|text|border(?:-[xytrblse])?|outline|ring(?:-offset)?|fill|stroke|from|via|to|decoration|accent|caret|shadow|inset-shadow|inset-ring|drop-shadow|divide|placeholder";
// `bg-pink-500` is Tailwind's own palette and `chalky-mint` is a product name, so a match
// needs a utility at a word start and nothing word-like after the name.
const CLASS = new RegExp(`(?<![\\w-])(?:${utility})-(${names})(?![\\w-])`, "g");
const VAR = new RegExp(`--color-(${names})(?![\\w-])`, "g");
const HEX = /(?<![\w&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;

/** Every string a component can carry a colour in: quotes, JSX attributes, template text. */
function eachString(context, visit) {
  const source = context.sourceCode;
  const check = (node) => visit(node, source.getText(node));
  return {
    Literal(node) {
      if (typeof node.value === "string") check(node);
    },
    TemplateElement: check,
  };
}

const noOldTokens = {
  meta: {
    type: "problem",
    fixable: "code",
    docs: { description: "Use colour role tokens, not the old colour names." },
    messages: {
      old: "`{{old}}` is a deprecated colour name (removed in 1.9). Use `{{role}}`.",
    },
    schema: [],
  },
  create(context) {
    return eachString(context, (node, text) => {
      for (const pattern of [CLASS, VAR]) {
        for (const match of text.matchAll(pattern)) {
          const old = match[1];
          const role = ROLE_FOR[old];
          const end = node.range[0] + match.index + match[0].length;
          const start = end - old.length;
          context.report({
            node,
            loc: {
              start: context.sourceCode.getLocFromIndex(start),
              end: context.sourceCode.getLocFromIndex(end),
            },
            messageId: "old",
            data: { old, role },
            fix: (fixer) => fixer.replaceTextRange([start, end], role),
          });
        }
      }
    });
  },
};

const noRawHex = {
  meta: {
    type: "problem",
    docs: { description: "No new raw colour codes in components." },
    messages: {
      hex: "Raw colour `{{hex}}`. Use a role token from src/styles.css or the brand kit.",
      overBaseline:
        "Raw colour `{{hex}}`: this file may keep its {{allowed}} old raw colours but no new ones. Use a role token.",
    },
    schema: [
      {
        type: "object",
        properties: { baseline: { type: "object", additionalProperties: { type: "integer" } } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const baseline = context.options[0]?.baseline ?? {};
    const file = path
      .relative(context.cwd, path.resolve(context.cwd, context.filename))
      .split(path.sep)
      .join("/");
    const allowed = baseline[file] ?? 0;
    const found = [];
    return {
      ...eachString(context, (node, text) => {
        for (const match of text.matchAll(HEX)) {
          const start = node.range[0] + match.index;
          found.push({ hex: match[0], start, end: start + match[0].length });
        }
      }),
      "Program:exit"() {
        for (const hit of found.slice(allowed)) {
          context.report({
            loc: {
              start: context.sourceCode.getLocFromIndex(hit.start),
              end: context.sourceCode.getLocFromIndex(hit.end),
            },
            messageId: allowed ? "overBaseline" : "hex",
            data: { hex: hit.hex, allowed: String(allowed) },
          });
        }
      },
    };
  },
};

export default { rules: { "no-old-tokens": noOldTokens, "no-raw-hex": noRawHex } };
