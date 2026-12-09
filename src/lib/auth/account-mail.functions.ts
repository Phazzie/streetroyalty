import { createServerFn } from "@tanstack/react-start";

/** Whether this site sends account emails: confirmation on sign-up, and password reset links. */
export const getAccountMail = createServerFn({ method: "GET" }).handler(async () => {
  const { accountMailReady } = await import("./account-mail.server.ts");
  return { ready: accountMailReady() };
});
