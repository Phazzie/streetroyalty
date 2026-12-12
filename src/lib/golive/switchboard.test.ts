import { describe, expect, it } from "vitest";
import { FEE_SETTINGS, MONEY_SETTINGS } from "../made/money-settings.ts";
import { PRINTFUL_WEBHOOK_EVENTS } from "../pod/webhook-events.ts";
import {
  MONEY_VARIABLES,
  SERVICES,
  TEST_ORDER_STEPS,
  VARIABLE_IN_ONE_LINE,
  VERCEL_STEPS,
} from "./services.ts";
import { switchboard, type Env, type ServiceReport, type Switchboard } from "./switchboard.ts";

/** Every value is a string that could not turn up in the board by accident. */
const SECRETS: Env = {
  DATABASE_URL: "postgresql://qzxv:Zq9wJd7Kx@ep-zzyx-qqvk.jwxq.example/vvkq",
  BETTER_AUTH_SECRET: "Yk3xQw0f9d2c7b61aa48e3Zt",
  BETTER_AUTH_URL: "https://qvzk.jxwq.example",
  STRIPE_SECRET_KEY: "sk_live_Hh7Qz51Nq0aXwVb",
  STRIPE_WEBHOOK_SECRET: "whsec_Jj2Xq8842KzWv",
  PRINTFUL_API_KEY: "Pf8Zk93bd7eQxJw",
  PRINTFUL_STORE_ID: "17203355",
  POD_MODE: "live",
  PAYMENTS_MODE: "live",
  PRINTFUL_WEBHOOK_SECRET: "Wb4Qza1c9e0XkJv",
  PRINT_FILE_SIGNING_SECRET: "Sg6Xq5d5d0b2fZwK",
  APP_PUBLIC_URL: "https://wqzj.kxvq.example",
  XAI_API_KEY: "xai-Lm5Zq77c0f4e2Xk",
  STUDIO_ADMIN_EMAILS: "qzowner@jxwq.example, zkfriend@jxwq.example",
};

function service(board: Switchboard, id: ServiceReport["id"]): ServiceReport {
  const found = board.services.find((item) => item.id === id);
  if (!found) throw new Error(`no ${id}`);
  return found;
}

function lamps(board: Switchboard): Record<string, string> {
  return Object.fromEntries(board.services.map((item) => [item.id, item.lamp]));
}

describe("switchboard", () => {
  it("reads an empty environment as everything off and nobody able to pay", () => {
    const board = switchboard({});
    expect(lamps(board)).toEqual({
      admins: "off",
      database: "off",
      signin: "off",
      payments: "off",
      printing: "off",
      pictures: "off",
    });
    expect(board.canPay).toBe(false);
    expect(board.next).toBe("admins");
    expect(board.podMode).toBe("unset");
    expect(board.paymentsMode).toBe("sandbox");
    expect(service(board, "database").missing).toEqual(["DATABASE_URL"]);
    expect(service(board, "database").now).toMatch(/vanish when it restarts/);
    expect(service(board, "payments").missing).toEqual([
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
    ]);
    expect(service(board, "printing").missing).toEqual([
      "PRINTFUL_API_KEY",
      "PRINT_FILE_SIGNING_SECRET",
      "APP_PUBLIC_URL",
      "PRINTFUL_WEBHOOK_SECRET",
      "PRINTFUL_STORE_ID",
      "POD_MODE",
    ]);
    expect(service(board, "printing").now).toMatch(/POD_MODE must be sandbox or live/);
  });

  it("reads a full environment as everything on", () => {
    const board = switchboard(SECRETS);
    expect(new Set(Object.values(lamps(board)))).toEqual(new Set(["on"]));
    expect(board.canPay).toBe(true);
    expect(board.next).toBeNull();
    expect(board.services.flatMap((item) => item.missing)).toEqual([]);
    expect(service(board, "payments").unlocks).toBe("People can pay.");
  });

  it("never gives back a value, a piece of one or its length", () => {
    const fixtures: Env[] = [
      SECRETS,
      { ...SECRETS, POD_MODE: "sandbox", PAYMENTS_MODE: "sandbox" },
      { ...SECRETS, PRINT_FILE_SIGNING_SECRET: "", STRIPE_WEBHOOK_SECRET: undefined },
      { ...SECRETS, DATABASE_URL: undefined },
    ];
    for (const env of fixtures) {
      const printed = JSON.stringify(switchboard(env));
      for (const [name, value] of Object.entries(env)) {
        if (!value || name === "POD_MODE" || name === "PAYMENTS_MODE") continue;
        expect(printed, `${name} leaked whole`).not.toContain(value);
        // No run of eight characters from any value, which covers prefixes and tails.
        for (let at = 0; at + 8 <= value.length; at += 1) {
          expect(printed, `${name} leaked in part`).not.toContain(value.slice(at, at + 8));
        }
      }
      // No lengths and no counts: outside the daily caps and the money settings the board
      // holds no number at all.
      const board = switchboard(env);
      expect(JSON.stringify({ ...board, caps: null, money: null })).not.toMatch(/[0-9]/);
      expect(printed).not.toContain("qzowner");
      expect(printed).not.toContain("zkfriend");
    }
  });

  it("treats a blank setting as missing", () => {
    const board = switchboard({ ...SECRETS, DATABASE_URL: "   ", STUDIO_ADMIN_EMAILS: " , ," });
    expect(service(board, "database").lamp).toBe("off");
    expect(service(board, "admins").lamp).toBe("off");
    expect(service(board, "admins").missing).toEqual(["STUDIO_ADMIN_EMAILS"]);
  });

  it("will not call payments on while a paid order would be forgotten", () => {
    const board = switchboard({ ...SECRETS, DATABASE_URL: undefined });
    const payments = service(board, "payments");
    expect(payments.lamp).toBe("partly");
    expect(payments.waitsOn).toEqual(["database"]);
    expect(payments.now).toMatch(/lost when it restarts/);
    expect(board.canPay).toBe(true);
    expect(board.ordersKept).toBe(false);
    expect(switchboard(SECRETS).ordersKept).toBe(true);
  });

  it("holds sign-in at partly until the database is on", () => {
    const board = switchboard({ ...SECRETS, DATABASE_URL: undefined });
    const signin = service(board, "signin");
    expect(signin.lamp).toBe("partly");
    expect(signin.waitsOn).toEqual(["database"]);
    expect(signin.missing).toEqual([]);
    expect(board.next).toBe("database");
  });

  it("says which half of sign-in is missing", () => {
    const noSecret = service(switchboard({ ...SECRETS, BETTER_AUTH_SECRET: "" }), "signin");
    expect(noSecret.lamp).toBe("partly");
    expect(noSecret.missing).toEqual(["BETTER_AUTH_SECRET"]);
    expect(noSecret.now).toMatch(/signed out/);
    const noUrl = service(switchboard({ ...SECRETS, BETTER_AUTH_URL: "" }), "signin");
    expect(noUrl.lamp).toBe("partly");
    expect(noUrl.missing).toEqual(["BETTER_AUTH_URL"]);
  });

  it("reads sign-in as off when the whole site has it switched off", () => {
    const signin = service(switchboard({ ...SECRETS, VITE_AUTH_ENABLED: "false" }), "signin");
    expect(signin.lamp).toBe("off");
    expect(signin.notes.join(" ")).toMatch(/VITE_AUTH_ENABLED/);
  });

  it("will not call payments on while printing is in sandbox, as checkout will not", () => {
    const board = switchboard({ ...SECRETS, PRINTFUL_API_KEY: undefined, POD_MODE: "sandbox" });
    expect(board.podMode).toBe("sandbox");
    expect(board.paymentsMode).toBe("live");
    const payments = service(board, "payments");
    expect(payments.lamp).toBe("partly");
    expect(payments.waitsOn).toEqual(["printing"]);
    expect(board.canPay).toBe(false);
    expect(service(board, "printing").lamp).toBe("off");
  });

  it("follows a mode setting over the keys, the way the app does", () => {
    const held = switchboard({ ...SECRETS, POD_MODE: "sandbox", PAYMENTS_MODE: "Sandbox " });
    expect(held.podMode).toBe("sandbox");
    expect(held.paymentsMode).toBe("sandbox");
    expect(service(held, "printing").lamp).toBe("off");
    expect(service(held, "printing").notes.join(" ")).toMatch(/POD_MODE is set to sandbox/);
    expect(service(held, "payments").lamp).toBe("off");
    expect(service(held, "payments").notes.join(" ")).toMatch(
      /PAYMENTS_MODE is not set to test or live/,
    );
    expect(held.canPay).toBe(false);

    const forced = switchboard({ POD_MODE: "live", PAYMENTS_MODE: "live" });
    expect(service(forced, "printing").lamp).toBe("partly");
    expect(service(forced, "printing").now).toMatch(/no Printful key/);
    expect(service(forced, "payments").lamp).toBe("partly");
    expect(service(forced, "payments").now).toMatch(/no Stripe key/);
    expect(forced.canPay).toBe(false);
  });

  it("reads Stripe test cards as partly, never as able to pay", () => {
    const testing = {
      ...SECRETS,
      POD_MODE: "sandbox",
      PAYMENTS_MODE: "test",
      STRIPE_SECRET_KEY: "sk_test_Qz8Xv",
    };
    const board = switchboard(testing);
    expect(board.paymentsMode).toBe("test");
    expect(service(board, "payments").lamp).toBe("partly");
    expect(service(board, "payments").now).toMatch(/test cards/);
    expect(board.canPay).toBe(false);

    const noHook = switchboard({ ...testing, STRIPE_WEBHOOK_SECRET: "" });
    expect(service(noHook, "payments").now).toMatch(/webhook secret/);

    const livePrint = switchboard({ ...testing, POD_MODE: "live" });
    expect(service(livePrint, "payments").now).toMatch(/must never order a real garment/);

    const noPrintMode = switchboard({ ...testing, POD_MODE: "" });
    expect(service(noPrintMode, "payments").now).toMatch(/POD_MODE is not set/);

    const noDatabase = switchboard({ ...testing, DATABASE_URL: "" });
    expect(service(noDatabase, "payments").now).toMatch(/only held in the server's memory/);

    const wrongKey = switchboard({ ...testing, STRIPE_SECRET_KEY: "sk_live_Qz8Xv" });
    expect(service(wrongKey, "payments").now).toMatch(/wrong kind/);
  });

  it("will not call live payments ready with a Stripe test key", () => {
    const board = switchboard({ ...SECRETS, STRIPE_SECRET_KEY: "sk_test_Qz8Xv" });
    expect(service(board, "payments").lamp).toBe("partly");
    expect(service(board, "payments").notes.join(" ")).toMatch(/cannot take real money/);
    expect(board.canPay).toBe(false);
  });

  it("walks printing from partly to on as each piece arrives", () => {
    const base: Env = { POD_MODE: "live", PRINTFUL_API_KEY: "k" };
    expect(service(switchboard(base), "printing").now).toMatch(/no Printful store/);
    const stored = { ...base, PRINTFUL_STORE_ID: "9" };
    expect(service(switchboard(stored), "printing").now).toMatch(/PRINT_FILE_SIGNING_SECRET/);
    const signed = { ...stored, PRINT_FILE_SIGNING_SECRET: "s" };
    expect(service(switchboard(signed), "printing").now).toMatch(/APP_PUBLIC_URL/);
    const addressed = { ...signed, APP_PUBLIC_URL: "https://shop.example" };
    const waiting = service(switchboard(addressed), "printing");
    expect(waiting.lamp).toBe("partly");
    expect(waiting.missing).toEqual(["PRINTFUL_WEBHOOK_SECRET"]);
    const done = service(switchboard({ ...addressed, PRINTFUL_WEBHOOK_SECRET: "w" }), "printing");
    expect(done.lamp).toBe("on");
    expect(done.variables.find((item) => item.name === "PRINTFUL_STORE_ID")).toEqual({
      name: "PRINTFUL_STORE_ID",
      need: "needed",
      set: true,
    });
  });

  it("warns that a payment can be lost without the Stripe webhook secret", () => {
    const board = switchboard({ ...SECRETS, STRIPE_WEBHOOK_SECRET: undefined });
    const payments = service(board, "payments");
    expect(payments.lamp).toBe("partly");
    expect(payments.missing).toEqual(["STRIPE_WEBHOOK_SECRET"]);
    expect(board.canPay).toBe(true);
  });

  it("reports the daily caps the app will enforce, and a zero as partly", () => {
    const defaults = switchboard({ XAI_API_KEY: "k" });
    expect(service(defaults, "pictures").lamp).toBe("on");
    expect(defaults.caps.image).toEqual({ visitor: 10, global: 150 });
    expect(defaults.caps.video).toEqual({ visitor: 2, global: 20 });
    expect(defaults.caps.text).toEqual({ visitor: 40, global: 1500 });
    const zeroed = switchboard({ XAI_API_KEY: "k", AI_DAILY_VIDEO: "0", AI_VISITOR_IMAGE: "12" });
    expect(zeroed.caps.video.global).toBe(0);
    expect(zeroed.caps.image.visitor).toBe(12);
    expect(service(zeroed, "pictures").lamp).toBe("partly");
    expect(service(zeroed, "pictures").now).toMatch(/video is capped at zero/);
  });

  it("lists every money setting with the number in use, like the daily caps", () => {
    const defaults = switchboard({});
    expect(defaults.money.map((item) => item.name)).toEqual([
      "MONEY_CARD_FEE_PERCENT",
      "MONEY_CARD_FEE_FIXED_CENTS",
      "MONEY_SHIPPING_ALLOWANCE_CENTS",
      "CLAUDE_PRICE_INPUT_USD_PER_MTOK",
      "CLAUDE_PRICE_OUTPUT_USD_PER_MTOK",
      "CLAUDE_PRICE_CACHE_WRITE_USD_PER_MTOK",
      "CLAUDE_PRICE_CACHE_READ_USD_PER_MTOK",
      "GROK_PRICE_INPUT_USD_PER_MTOK",
      "GROK_PRICE_CACHED_INPUT_USD_PER_MTOK",
      "GROK_PRICE_OUTPUT_USD_PER_MTOK",
    ]);
    expect(defaults.money.every((item) => item.status === "default")).toBe(true);
    expect(Object.fromEntries(defaults.money.map((item) => [item.name, item.value]))).toEqual({
      MONEY_CARD_FEE_PERCENT: 2.9,
      MONEY_CARD_FEE_FIXED_CENTS: 30,
      MONEY_SHIPPING_ALLOWANCE_CENTS: 2500,
      CLAUDE_PRICE_INPUT_USD_PER_MTOK: 4,
      CLAUDE_PRICE_OUTPUT_USD_PER_MTOK: 20,
      CLAUDE_PRICE_CACHE_WRITE_USD_PER_MTOK: 5,
      CLAUDE_PRICE_CACHE_READ_USD_PER_MTOK: 0.2,
      GROK_PRICE_INPUT_USD_PER_MTOK: 2,
      GROK_PRICE_CACHED_INPUT_USD_PER_MTOK: 0.3,
      GROK_PRICE_OUTPUT_USD_PER_MTOK: 6,
    });
    const tuned = switchboard({
      MONEY_CARD_FEE_PERCENT: "3.5",
      MONEY_CARD_FEE_FIXED_CENTS: "abc",
      CLAUDE_PRICE_INPUT_USD_PER_MTOK: "1",
    });
    const read = (name: string) => tuned.money.find((item) => item.name === name);
    expect(read("MONEY_CARD_FEE_PERCENT")).toEqual({
      name: "MONEY_CARD_FEE_PERCENT",
      unit: "percent",
      status: "used",
      value: 3.5,
    });
    // A typo is not "your setting": the board says it could not be read and uses the default.
    expect(read("MONEY_CARD_FEE_FIXED_CENTS")).toMatchObject({ status: "unreadable", value: 30 });
    // Below the list price is held to it.
    expect(read("CLAUDE_PRICE_INPUT_USD_PER_MTOK")).toMatchObject({ status: "held", value: 4 });
  });

});

describe("the checklist", () => {
  it("lists the services in the order to switch them on", () => {
    expect(SERVICES.map((item) => item.id)).toEqual([
      "admins",
      "database",
      "signin",
      "payments",
      "printing",
      "pictures",
    ]);
  });

  it("names every setting once, in capitals", () => {
    const names = SERVICES.flatMap((item) => item.variables.map((variable) => variable.name));
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[A-Z][A-Z0-9_]+$/);
  });

  it("states each fee setting's own default and limit, from the reader's numbers", () => {
    for (const setting of Object.values(FEE_SETTINGS)) {
      const what = MONEY_VARIABLES.find((item) => item.name === setting.name)?.what ?? "";
      expect(what).toContain(`${setting.fallback} when left out`);
      expect(what).toContain(`at most ${setting.high}`);
    }
  });

  it("explains every money setting the app reads, once each", () => {
    expect(MONEY_VARIABLES.map((item) => item.name)).toEqual(
      MONEY_SETTINGS.map((item) => item.name),
    );
    const service = new Set(SERVICES.flatMap((item) => item.variables.map((variable) => variable.name)));
    for (const item of MONEY_VARIABLES) expect(service.has(item.name)).toBe(false);
  });

  it("names every Printful event Connect webhooks asks for, holds included", () => {
    const printing = SERVICES.find((item) => item.id === "printing");
    const line = printing?.steps.find((step) => step.includes("order_put_hold_approval")) ?? "";
    for (const event of PRINTFUL_WEBHOOK_EVENTS) expect(line).toContain(event);
    expect(line).toContain("shipment_remove_hold");
  });

  it("keeps the house voice: no exclamation marks, every line ends", () => {
    const lines = [
      ...MONEY_VARIABLES.map((item) => item.what),
      VARIABLE_IN_ONE_LINE,
      ...VERCEL_STEPS,
      ...TEST_ORDER_STEPS,
      ...SERVICES.flatMap((item) => [
        item.unlocks,
        item.without,
        ...item.steps,
        ...item.variables.map((variable) => variable.what),
      ]),
    ];
    for (const line of lines) {
      expect(line).not.toContain("!");
      expect(line.length).toBeGreaterThan(8);
    }
  });
});
