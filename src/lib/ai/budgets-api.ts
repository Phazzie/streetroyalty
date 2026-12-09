import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";

export const aiBudgets = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { listAiBudgets } = await import("./budgets.server.ts");
    return listAiBudgets(context.userId);
  });

export const setAiBudget = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { email?: string; dailyUsd?: number }) => ({
    email: String(input?.email ?? ""),
    // Only a real number: Number(null) and Number("") are 0, which would switch Claude off.
    dailyUsd: typeof input?.dailyUsd === "number" ? input.dailyUsd : Number.NaN,
  }))
  .handler(async ({ data, context }) => {
    const { saveAiBudget } = await import("./budgets.server.ts");
    return saveAiBudget(context.userId, data.email, data.dailyUsd);
  });

export const clearAiBudget = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { email?: string }) => ({ email: String(input?.email ?? "") }))
  .handler(async ({ data, context }) => {
    const { removeAiBudget } = await import("./budgets.server.ts");
    return removeAiBudget(context.userId, data.email);
  });

export const vouchAiBudget = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { email?: string }) => ({ email: String(input?.email ?? "") }))
  .handler(async ({ data, context }) => {
    const { vouchForEmail } = await import("./budgets.server.ts");
    return vouchForEmail(context.userId, data.email);
  });
