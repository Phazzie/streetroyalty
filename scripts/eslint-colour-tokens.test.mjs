import { ESLint, RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, describe, expect, it } from "vitest";
import plugin, { OLD_TOKENS } from "./eslint-colour-tokens.mjs";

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
  ],
});

tester.run("no-raw-hex", plugin.rules["no-raw-hex"], {
  valid: [
    'const a = "bg-accent";',
    'const a = "#faq";',
    {
      code: 'const a = ["#0a0a0b", "#fff"];',
      filename: "src/components/tag/old.tsx",
      options: [{ baseline: { "src/components/tag/old.tsx": 2 } }],
    },
  ],
  invalid: [
    { code: 'const a = <div style={{ color: "#e0182d" }} />;', errors: [{ messageId: "hex" }] },
    { code: "const css = `.x { color: #14081c; border-color: #000; }`;", errors: 2 },
    {
      code: 'const a = ["#0a0a0b", "#fff", "#123456"];',
      filename: "src/components/tag/old.tsx",
      options: [{ baseline: { "src/components/tag/old.tsx": 2 } }],
      errors: [{ messageId: "overBaseline" }],
    },
  ],
});

describe("the real lint config", () => {
  const eslint = new ESLint();
  const lint = async (filePath, code) => {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages.map((m) => m.ruleId);
  };
  const tsx = 'export const A = () => <p className="text-lilac">x</p>;\n';

  it("fails an old token in a lane file", async () => {
    expect(await lint("src/components/site/fixture.tsx", tsx)).toContain("colour/no-old-tokens");
    expect(await lint("src/routes/fixture.tsx", tsx)).toContain("colour/no-old-tokens");
  });

  it("passes an old token in an allow-listed file", async () => {
    for (const file of [
      "src/components/studio/fixture.tsx",
      "src/components/stores/fixture.tsx",
      "src/components/golive/fixture.tsx",
      "src/components/rack/money-split.tsx",
      "src/routes/rack.$slug.tsx",
      "src/routes/store.tsx",
    ]) {
      expect(await lint(file, tsx), file).not.toContain("colour/no-old-tokens");
    }
  });

  it("fails a new raw colour in a lane component but not in another lane's", async () => {
    const hex = 'export const A = () => <p style={{ color: "#e0182d" }}>x</p>;\n';
    expect(await lint("src/components/site/fixture.tsx", hex)).toContain("colour/no-raw-hex");
    expect(await lint("src/components/studio/fixture.tsx", hex)).not.toContain("colour/no-raw-hex");
  });

  it("knows every old name", () => {
    expect(OLD_TOKENS).toEqual(
      expect.arrayContaining(["cream", "lilac", "mint", "pipe", "pink", "lime", "blue"]),
    );
    expect(OLD_TOKENS).toEqual(
      expect.arrayContaining(["orange", "violet", "cyan", "amber", "lilac-soft", "mint-soft"]),
    );
  });
});
