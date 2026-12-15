/** Shared between the AI budgets page and its server code. */

export const AI_BUDGETS_ONLY = "Only the people who run the shop can see AI budgets.";

/** Vouching would hand admin or a house kit to whoever typed the email, so these prove themselves. */
export const VOUCH_LISTED =
  "This email is on the shop's admin or house designer list, so it has to prove itself: sign in through Grok, or turn on account mail and use the emailed link.";

export type AiBudgetRow = {
  email: string;
  /** The person's own daily budget, in dollars. */
  dailyUsd: number;
  /** page: saved on the AI budgets page. setting: AI_CLAUDE_BUDGETS. list: the older bigger-share list. */
  source: "page" | "setting" | "list";
  /** What they can really spend today: their own pot, or their budget held to the site's daily cap. */
  allowedUsd: number;
  /**
   * The own pot AI_CLAUDE_BUDGETS gives this email, spent on top of the site's day; 0 for
   * none. It wins over a budget set here, and counts once the account is proven.
   */
  ownPotUsd: number;
  /** Null when today's spend can't be read. */
  spentTodayUsd: number | null;
  /**
   * account: no account uses this email yet. unproven: one does, but its email isn't proven,
   * so the budget doesn't count for it yet. proven: the budget counts.
   */
  account: "none" | "unproven" | "proven";
};

export type AiBudgetBoard = {
  /** The whole site's Claude budget for a day. */
  siteDailyUsd: number;
  /** What everyone without their own budget gets. */
  usualUsd: number;
  /** Today's own pots on proven accounts added up: what Claude may spend on top of the site's day. */
  ownPotsUsd: number;
  people: AiBudgetRow[];
};
