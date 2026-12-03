/** Responses in the shape the Claude Messages API returns. The live job checks these keys still exist. */

export type FakeUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
};

export const claudeMessage = (
  text: string,
  usage: FakeUsage = { input_tokens: 1000, output_tokens: 200 },
  stopReason = "end_turn",
) => ({
  id: "msg_test",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: text ? [{ type: "text", text }] : [],
  stop_reason: stopReason,
  stop_sequence: null,
  usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...usage },
});

export const CLAUDE_KEYS = {
  message: ["content", "stop_reason", "usage"],
  usage: ["input_tokens", "output_tokens"],
};
