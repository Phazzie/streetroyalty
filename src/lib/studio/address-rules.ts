/**
 * Address rules for the two countries with a fixed list of states: the browser runs them
 * before quoting, and `parseRecipient` runs them again on the server, which stays the guard.
 * Everywhere else the printer's own quote decides.
 */

/** The 50 states, DC, the territories and the military codes. */
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
  "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
  "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT",
  "VA", "WA", "WV", "WI", "WY", "DC", "PR", "GU", "VI", "AS", "MP", "AA", "AE", "AP",
] as const;

export const CA_PROVINCES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"] as const;

const RULES: Record<string, { codes: readonly string[]; postal: RegExp; badState: string; badPostal: string }> = {
  US: {
    codes: US_STATES,
    postal: /^\d{5}(-\d{4})?$/,
    badState: "That's not a US state code. Use two letters, like NY.",
    badPostal: "A US ZIP is 5 digits, like 11201.",
  },
  CA: {
    codes: CA_PROVINCES,
    postal: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/,
    badState: "That's not a Canadian province code. Use two letters, like ON.",
    badPostal: "A Canadian postal code looks like K1A 0B1.",
  },
};

/** The postal code as it is stored: Canadian ones upper-cased, the rest as typed. */
export function cleanPostal(countryCode: string, zip: string): string {
  return countryCode.trim().toUpperCase() === "CA" ? zip.trim().toUpperCase() : zip.trim();
}

/**
 * What is wrong with a US or Canadian state and postal code, in words a buyer can act on, or
 * null. A missing state or postal code is left to the checks that ask for one.
 */
export function addressProblem(input: { countryCode?: string; stateCode?: string; zip?: string }): string | null {
  const country = String(input.countryCode ?? "").trim().toUpperCase();
  const rule = RULES[country];
  if (!rule) return null;
  const state = String(input.stateCode ?? "").trim().toUpperCase();
  const zip = cleanPostal(country, String(input.zip ?? ""));
  if (state && !rule.codes.includes(state)) return rule.badState;
  if (zip && !rule.postal.test(zip)) return rule.badPostal;
  return null;
}
