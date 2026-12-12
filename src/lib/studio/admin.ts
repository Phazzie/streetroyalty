/** The emails in STUDIO_ADMIN_EMAILS: split on commas, trimmed, lower case, blanks dropped. */
export function adminEmails(allowList: string | undefined): string[] {
  return (allowList ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

/** Comma-separated sign-in emails allowed to reconfigure the shared Printful webhook. */
export function isStudioAdmin(
  email: string | null | undefined,
  allowList: string | undefined,
): boolean {
  const allow = adminEmails(allowList);
  if (!email || allow.length === 0) return false;
  return allow.includes(email.trim().toLowerCase());
}
