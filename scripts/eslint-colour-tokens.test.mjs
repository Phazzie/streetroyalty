import { readFileSync } from "node:fs";
import { ESLint, RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, describe, expect, it } from "vitest";
import plugin, { BASELINE_FILE, OLD_TOKENS, ROLE_FOR } from "./eslint-colour-tokens.mjs";

// RuleTester reports through these globals; vitest provides them under other names.
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;
RuleTester.afterAll = afterAll;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const file = "src/components/tag/old.tsx";

tester.run("no-old-tokens", plugin.rules["no-old-tokens"], {
  valid: [
    'const a = <p className="text-accent-deco border-accent/40" />;',
    'const a = "bg-sunk hover:bg-sunk text-accent-soft border-bone-soft";',
    "const css = `.x { background: var(--color-steel); }`;",
    // Tailwind's own palette shades are not our tokens.
    'const a = "bg-pink-500 text-blue-600";',
    // Product names and local class names that happen to contain a colour word.
    'const a = ["tee-heavy-chalky-mint", "mw-pink", "/model/lilac.jpg", "sr-rep-stamp-pink"];',
    "const css = `.sr-ft { --pipe: 6px; width: var(--pipe); }`;",
    // A file may keep the old names its baseline lists, up to that count.
    {
      code: 'const a = "bg-cream"; const b = "var(--color-cream)";',
      filename: file,
      options: [{ baseline: { [file]: { old: { cream: 2 } } } }],
    },
  ],
  invalid: [
    {
      code: 'const a = <p className="text-lilac" />;',
      output: 'const a = <p className="text-accent-deco" />;',
      errors: [{ messageId: "old" }],
    },
    {
      code: 'const a = "hover:bg-cream";',
      output: 'const a = "hover:bg-sunk";',
      errors: [{ messageId: "old" }],
    },
    {
      code: 'const a = "border-pipe/40";',
      output: 'const a = "border-accent/40";',
      errors: [{ messageId: "old" }],
    },
    {
      code: 'const a = "md:border-pipe text-lilac-soft";',
      output: 'const a = "md:border-accent text-accent-soft";',
      errors: [{ messageId: "old" }, { messageId: "old" }],
    },
    {
      code: 'const a = "text-shadow-lilac mask-t-from-cream mask-radial-to-pipe/50";',
      output: 'const a = "text-shadow-accent-deco mask-t-from-sunk mask-radial-to-accent/50";',
      errors: 3,
    },
    {
      code: 'const a = { color: "var(--color-orange)" };',
      output: 'const a = { color: "var(--color-flare)" };',
      errors: [{ messageId: "old" }],
    },
    {
      code: "const css = `.x { box-shadow: 0 0 0 var(--color-mint-soft); }`;",
      output: "const css = `.x { box-shadow: 0 0 0 var(--color-bone-soft); }`;",
      errors: [{ messageId: "old" }],
    },
    {
      code: "const c = `p-2 ${on ? 'x' : 'y'} bg-amber`;",
      output: "const c = `p-2 ${on ? 'x' : 'y'} bg-warn`;",
      errors: [{ messageId: "old" }],
    },
    // Baselined files: a name not on the list, one use too many, or a stale count all fail.
    {
      code: 'const a = "bg-cream text-lilac";',
      output: 'const a = "bg-cream text-accent-deco";',
      filename: file,
      options: [{ baseline: { [file]: { old: { cream: 1 } } } }],
      errors: [{ messageId: "old", data: { old: "lilac", role: "accent-deco" } }],
    },
    {
      code: 'const a = "bg-cream hover:bg-cream";',
      output: 'const a = "bg-cream hover:bg-sunk";',
      filename: file,
      options: [{ baseline: { [file]: { old: { cream: 1 } } } }],
      errors: [{ messageId: "old" }],
    },
    {
      code: 'const a = "bg-sunk";',
      filename: file,
      options: [{ baseline: { [file]: { old: { cream: 1 } } } }],
      errors: [{ messageId: "stale" }],
    },
  ],
});

tester.run("no-raw-hex", plugin.rules["no-raw-hex"], {
  valid: [
    'const a = "bg-accent";',
    'const a = "#faq";',
    // Links to a page anchor are not colours.
    'const a = <a href="#fade">x</a>;',
    "const a = <a href={`#add`}>x</a>;",
    'const a = { href: "#bad" };',
    'const a = <path fill="url(#fade)" />;',
    "const css = `.x { color: rgb(var(--r)); background: color-mix(in srgb, var(--color-bg) 50%, transparent); }`;",
    'const a = "my_rgba";',
    {
      code: 'const a = ["#0a0a0b", "#FFF", "#0a0a0b"];',
      filename: file,
      options: [{ baseline: { [file]: { hex: { "#0a0a0b": 2, "#fff": 1 } } } }],
    },
  ],
  invalid: [
    { code: 'const a = <div style={{ color: "#e0182d" }} />;', errors: [{ messageId: "hex" }] },
    { code: "const css = `.x { color: #14081c; border-color: #000; }`;", errors: 2 },
    {
      code: "const css = `.x { color: rgb(255 255 255 / 14%); a: rgba(0,0,0,.5); b: hsl(0 0% 0%); c: oklch(0.7 0.1 30); }`;",
      errors: 4,
    },
    // A swapped value is a new colour even when the count stays the same; the error lands on it.
    {
      code: 'const a = ["#0a0a0b", "#ff00ff"];',
      filename: file,
      options: [{ baseline: { [file]: { hex: { "#0a0a0b": 1, "#fff": 1 } } } }],
      errors: [{ messageId: "stale" }, { messageId: "hex", data: { hex: "#ff00ff" }, column: 24 }],
    },
    {
      code: 'const a = ["#0a0a0b", "#0a0a0b"];',
      filename: file,
      options: [{ baseline: { [file]: { hex: { "#0a0a0b": 1 } } } }],
      errors: [{ messageId: "overBaseline" }],
    },
    // A count set too high fails, so the baseline only ever shrinks.
    {
      code: 'const a = "#0a0a0b";',
      filename: file,
      options: [{ baseline: { [file]: { hex: { "#0a0a0b": 3 } } } }],
      errors: [{ messageId: "stale" }],
    },
    {
      code: 'const a = "drop-shadow-[0_10px_30px_rgba(0,0,0,0.9)]";',
      errors: [{ messageId: "hex" }],
    },
  ],
});

describe("the real lint config", () => {
  const eslint = new ESLint();
  const lint = async (filePath, code) => {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages.map((m) => m.ruleId);
  };
  const baseline = JSON.parse(readFileSync(BASELINE_FILE, "utf8"));

  it("fails an old token in a lane file", async () => {
    const tsx = 'export const A = () => <p className="text-lilac">x</p>;\n';
    expect(await lint("src/components/site/fixture.tsx", tsx)).toContain("colour/no-old-tokens");
    expect(await lint("src/routes/fixture.tsx", tsx)).toContain("colour/no-old-tokens");
  });

  it("passes a baselined file's old names, but not one more", async () => {
    const entry = Object.entries(baseline).find(([, e]) => e.old);
    if (!entry) return; // every lane has cleared its old names
    const [path, { old }] = entry;
    const code = readFileSync(path, "utf8");
    expect(await lint(path, code)).not.toContain("colour/no-old-tokens");
    const extra = `\nexport const extra = "bg-${Object.keys(old)[0]}";\n`;
    expect(await lint(path, code + extra)).toContain("colour/no-old-tokens");
  });

  it("checks raw colours in every lane's components, tests aside", async () => {
    const hex = 'export const A = () => <p style={{ color: "#e0182d" }}>x</p>;\n';
    expect(await lint("src/components/site/fixture.tsx", hex)).toContain("colour/no-raw-hex");
    expect(await lint("src/components/studio/fixture.tsx", hex)).toContain("colour/no-raw-hex");
    expect(await lint("src/components/site/fixture.dom.test.tsx", hex)).not.toContain(
      "colour/no-raw-hex",
    );
  });

  it("checks raw colours in the pictures, emails and routes, but not in tokens.ts", async () => {
    const ts = 'export const ink = "#e0182d";\n';
    expect(await lint("src/lib/email/fixture.ts", ts)).toContain("colour/no-raw-hex");
    expect(await lint("src/lib/gfx/garments/index.ts", ts)).toContain("colour/no-raw-hex");
    expect(await lint("src/components/tag/story-card.ts", ts)).toContain("colour/no-raw-hex");
    const tsx = 'export const A = () => <p style={{ color: "#e0182d" }}>x</p>;\n';
    expect(await lint("src/routes/fixture.tsx", tsx)).toContain("colour/no-raw-hex");
    expect(await lint("src/lib/tokens.ts", ts)).not.toContain("colour/no-raw-hex");
    expect(await lint("src/lib/email/fixture.test.ts", ts)).not.toContain("colour/no-raw-hex");
  });

  it("names the PR that clears each other lane's entry", () => {
    for (const [path, entry] of Object.entries(baseline)) {
      if (
        /components\/(studio|stores|golive)\/|money-split|rack\.\$slug|routes\/store\.tsx/.test(
          path,
        )
      ) {
        expect(entry.clearedBy, path).toBeTruthy();
      }
    }
  });
});

describe("old names", () => {
  it("match the deprecated aliases in src/styles.css", () => {
    const css = readFileSync("src/styles.css", "utf8");
    const theme = css.slice(css.indexOf("@theme"), css.indexOf("@layer base"));
    const aliases = Object.fromEntries(
      [...theme.matchAll(/--color-([a-z-]+): var\(--color-([a-z-]+)\);/g)].map((m) => [m[1], m[2]]),
    );
    expect(aliases).toEqual(ROLE_FOR);
    expect(OLD_TOKENS).toHaveLength(13);
  });
});
