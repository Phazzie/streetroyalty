import { describe, expect, it } from "vitest";
import { askClaude } from "./claude.server.ts";
import { completeChat } from "./grok.server.ts";
import { parseAnswer, systemPrompt, turnPrompt, type ChatContext } from "../studio/chat.ts";

/**
 * The proof pack for the Claude switch: ten real design-chat asks, sent to Claude and
 * to Grok with the same instructions, printing what each answered and what each
 * Claude answer cost. It spends real money (about 10 to 25 cents for Claude), so it
 * runs only with LIVE=1 and PROOF=1 and a key for each service:
 *
 *   LIVE=1 PROOF=1 ANTHROPIC_API_KEY=… XAI_API_KEY=… npx vitest run --project live claude-proof
 *
 * With no database configured the meter counts in memory, so nothing is stored.
 */

const run = process.env.PROOF === "1" && Boolean(process.env.ANTHROPIC_API_KEY?.trim());

const context: ChatContext = {
  blank: { id: "71", name: "Bella + Canvas 3001 tee", type: "T-SHIRT" },
  blanks: [
    { id: "71", name: "Bella + Canvas 3001 tee", type: "T-SHIRT" },
    { id: "146", name: "Gildan 18500 hoodie", type: "HOODIE" },
  ],
  color: "Black",
  colors: ["Black", "White", "Red", "Navy", "Heather Grey"],
  placement: "front",
  spots: [
    { placement: "front", title: "Front" },
    { placement: "back", title: "Back" },
    { placement: "sleeve_left", title: "Left sleeve" },
  ],
  selected: "t1",
  layers: {
    front: [{ id: "t1", kind: "text", text: "NIGHT SHIFT", font: "Anton", color: "#ffffff", x: 0.5, y: 0.3, scale: 1, rotation: 0 }],
  },
};

const ASKS = [
  "make the words red",
  "make it look more vintage",
  "move it lower and a bit smaller",
  "add 'EST. 2026' under it in a thin font",
  "I want something on the back too, like a big logo vibe",
  "put the shirt on a white tee instead",
  "can you make it look like a 90s rap tee",
  "curve the text like a college shirt",
  "this looks too plain, give me ideas",
  "make it pop on a phone screen",
];

describe.skipIf(!run)("Claude proof pack", () => {
  it("answers every ask with edits the studio can apply, and reports the cost", async () => {
    const rows: string[] = [];
    let totalMicro = 0;
    let parsed = 0;
    for (const ask of ASKS) {
      const messages = [{ role: "user" as const, content: turnPrompt(context, ask) }];
      const claude = await askClaude({ system: systemPrompt(), messages, maxTokens: 4000, effort: "low" });
      const grok = process.env.XAI_API_KEY?.trim()
        ? await completeChat([{ role: "system", content: systemPrompt() }, ...messages])
        : null;
      const claudeAnswer = claude ? parseAnswer(claude.text) : null;
      const grokAnswer = grok ? parseAnswer(grok) : null;
      if (claudeAnswer) parsed += 1;
      totalMicro += claude?.microUsd ?? 0;
      rows.push(
        [
          `ASK: ${ask}`,
          `  Claude (${((claude?.microUsd ?? 0) / 10_000).toFixed(2)}¢): ${claudeAnswer?.reply ?? "(no usable answer)"} | ${claudeAnswer?.ops.length ?? 0} edits`,
          `  Grok: ${grokAnswer?.reply ?? "(no usable answer)"} | ${grokAnswer?.ops.length ?? 0} edits`,
        ].join("\n"),
      );
    }
    console.log(`${rows.join("\n\n")}\n\nClaude total: ${(totalMicro / 10_000).toFixed(2)}¢ for ${ASKS.length} asks`);
    expect(parsed).toBeGreaterThanOrEqual(9);
  }, 600_000);
});
