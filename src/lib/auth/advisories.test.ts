import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * We stay on better-auth 1.6 (ticket 7.17). These advisories have no 1.6 backport, and
 * none reaches this site because of how auth is set up. This test reads the source and
 * fails the day that stops being true, so the fix is "move to better-auth >= <fixed>
 * first", not a surprise in production.
 *
 * In `npm audit` (Dec 12 2026):
 * - GHSA-965c-763c-88jm, OAuth state can be used as a Magic Link (critical, fixed 1.7.7).
 *   Needs the magicLink plugin. We have none.
 * - GHSA-r4xp-prcw-77qf, OAuth Proxy lets an attacker sign in as another user (fixed 1.7.7).
 *   Needs the oAuthProxy plugin. We have none.
 * - GHSA-q84f-53jg-9ppm, device login approval hides the client (fixed 1.7.0-rc.3).
 *   Needs the device authorization plugin. We have none.
 * - GHSA-44jh-23m7-hpcf, concurrent requests can exceed rate limits on PostgreSQL (low,
 *   fixed 1.7.7). Only rate limits stored in the database or secondary storage. Ours are
 *   in memory: `rateLimit` has no `storage`, betterAuth has no `secondaryStorage`.
 *
 * Better Auth's November 2026 release, not yet in `npm audit` (all fixed 1.7.16):
 * - GHSA-9hm7-xhfp-cx58, OAuth sign-in can treat an unverified provider email as verified.
 *   Providers in `trustedProviders` are exempt (every broker provider is), and the
 *   genericOAuth case needs a JWKS provider; ours use static endpoints, no `discoveryUrl`.
 * - GHSA-hwq2-v29r-p69r, email-change links stay valid after the address changes hands.
 *   Needs `user.changeEmail`. Off here.
 * - GHSA-fvxx-76fc-893x, revoked sessions stay valid with secondary storage or the cookie
 *   cache. Our cookie cache is bounded by its 60 s maxAge (documented); the worse cases
 *   are bulk revocation with secondary storage and the passkey, device and 2FA routes.
 * - GHSA-q747-mqgr-4gh7 (phone numbers), GHSA-2f9c-7xj7-gh55 (email OTP): plugins we don't use.
 */

type Guard = { advisory: string; fixedIn: string; problem: string };

// Plugins whose advisories apply as soon as they are imported or called.
const PLUGINS: Record<string, Guard> = {
  magicLink: {
    advisory: "GHSA-965c-763c-88jm (OAuth state can be used as a Magic Link)",
    fixedIn: "1.7.7",
    problem: "the magicLink plugin",
  },
  oAuthProxy: {
    advisory: "GHSA-r4xp-prcw-77qf (OAuth Proxy lets an attacker sign in as another user)",
    fixedIn: "1.7.7",
    problem: "the oAuthProxy plugin",
  },
  deviceAuthorization: {
    advisory: "GHSA-q84f-53jg-9ppm (device login approval hides the client)",
    fixedIn: "1.7.0",
    problem: "the device authorization plugin",
  },
  deviceCodeGrant: {
    advisory: "GHSA-q84f-53jg-9ppm (device login approval hides the client)",
    fixedIn: "1.7.0",
    problem: "the device authorization plugin",
  },
  passkey: {
    advisory: "GHSA-fvxx-76fc-893x (passkey registration accepts a revoked, cached session)",
    fixedIn: "1.7.16",
    problem: "the passkey plugin with our cookie cache",
  },
  twoFactor: {
    advisory: "GHSA-fvxx-76fc-893x (2FA enrollment accepts a revoked, cached session)",
    fixedIn: "1.7.16",
    problem: "the twoFactor plugin with our cookie cache",
  },
  phoneNumber: {
    advisory: "GHSA-q747-mqgr-4gh7 (phone numbers can be claimed before they are verified)",
    fixedIn: "1.7.16",
    problem: "the phoneNumber plugin",
  },
  emailOTP: {
    advisory: "GHSA-2f9c-7xj7-gh55 (email OTP attempt limit can be raced)",
    fixedIn: "1.7.16",
    problem: "the emailOTP plugin",
  },
};

const RATE_LIMIT_STORAGE: Guard = {
  advisory: "GHSA-44jh-23m7-hpcf (concurrent requests can exceed rate limits on PostgreSQL)",
  fixedIn: "1.7.7",
  problem: "rate limits stored outside memory (`rateLimit.storage`)",
};
const SECONDARY_STORAGE: Guard[] = [
  { ...RATE_LIMIT_STORAGE, problem: "`secondaryStorage`" },
  {
    advisory: "GHSA-fvxx-76fc-893x (revoked sessions stay valid with secondary storage)",
    fixedIn: "1.7.16",
    problem: "`secondaryStorage`",
  },
];
const CHANGE_EMAIL: Guard = {
  advisory: "GHSA-hwq2-v29r-p69r (email-change links stay valid after the address changes hands)",
  fixedIn: "1.7.16",
  problem: "`user.changeEmail`",
};
const OAUTH_EMAIL: Guard = {
  advisory:
    "GHSA-9hm7-xhfp-cx58 (OAuth sign-in can treat an unverified provider email as verified)",
  fixedIn: "1.7.16",
  problem: "",
};

type Version = [number, number, number];

function parseVersion(text: string): Version {
  const [major = 0, minor = 0, patch = 0] = (text.match(/\d+\.\d+\.\d+/)?.[0] ?? "0.0.0")
    .split(".")
    .map(Number);
  return [major, minor, patch];
}

function atLeast(have: Version, want: Version): boolean {
  for (let i = 0; i < 3; i++) {
    if (have[i] !== want[i]) return (have[i] ?? 0) > (want[i] ?? 0);
  }
  return true;
}

// The lowest version package.json allows: "~1.6.35" -> 1.6.35, ">=1.7.7" -> 1.7.7.
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  dependencies: Record<string, string>;
};
const allowed = parseVersion(pkg.dependencies["better-auth"] ?? "");

// Once the range can't install a version with the hole, the check has nothing to guard.
function stillExposed(guard: Guard): boolean {
  return !atLeast(allowed, parseVersion(guard.fixedIn));
}

function failure(guard: Guard, where: string): string {
  return `${guard.advisory}: ${guard.problem} in ${where}. better-auth ${pkg.dependencies["better-auth"]} has no fix; move to better-auth >= ${guard.fixedIn} first.`;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

// Comments may name these things (to say why we don't use them); only code counts.
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
}

const sources = sourceFiles("src").map((file) => ({
  file,
  text: code(readFileSync(file, "utf8")),
}));
const serverFile = join("src", "lib", "auth", "server.ts");
const server = code(readFileSync(serverFile, "utf8"));

// The `{ ... }` object that follows `key:` in `text`, or "" when there is none.
function objectAfter(text: string, key: string): string {
  const at = text.search(new RegExp(`\\b${key}\\s*:\\s*\\{`));
  if (at < 0) return "";
  const open = text.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}" && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

describe("better-auth advisories we are exposed to on the 1.6 line stay unreachable", () => {
  it("reads a version from package.json's better-auth range", () => {
    expect(allowed[0]).toBeGreaterThanOrEqual(1);
  });

  it("no source imports or calls a plugin with an open advisory", () => {
    const problems: string[] = [];
    for (const [name, guard] of Object.entries(PLUGINS)) {
      if (!stillExposed(guard)) continue;
      const imported = new RegExp(
        `import[^;]*\\b${name}\\b[^;]*from\\s*["'](better-auth|@better-auth)`,
      );
      const called = new RegExp(`\\b${name}\\s*\\(`);
      for (const { file, text } of sources) {
        if (imported.test(text) || called.test(text)) problems.push(failure(guard, file));
      }
    }
    expect(problems).toEqual([]);
  });

  it("rate limits stay in memory", () => {
    if (!stillExposed(RATE_LIMIT_STORAGE)) return;
    const rateLimit = objectAfter(server, "rateLimit");
    expect(rateLimit, "server.ts has no rateLimit block; re-check where it went").not.toBe("");
    const problems = /\bstorage\s*:/.test(rateLimit)
      ? [failure(RATE_LIMIT_STORAGE, `${serverFile} rateLimit`)]
      : [];
    expect(problems).toEqual([]);
  });

  it("nothing configures secondaryStorage", () => {
    const problems: string[] = [];
    for (const guard of SECONDARY_STORAGE) {
      if (!stillExposed(guard)) continue;
      for (const { file, text } of sources) {
        if (/\bsecondaryStorage\b/.test(text)) problems.push(failure(guard, file));
      }
    }
    expect(problems).toEqual([]);
  });

  it("people can't change their email through better-auth", () => {
    if (!stillExposed(CHANGE_EMAIL)) return;
    const problems = sources
      .filter(({ text }) => /\bchangeEmail\s*:/.test(text))
      .map(({ file }) => failure(CHANGE_EMAIL, file));
    expect(problems).toEqual([]);
  });

  it("broker sign-in stays trusted and off discovery/JWKS", () => {
    if (!stillExposed(OAUTH_EMAIL)) return;
    const problems: string[] = [];
    if (/\b(discoveryUrl|jwksUrl|jwks)\s*:/.test(server)) {
      problems.push(
        failure(
          { ...OAUTH_EMAIL, problem: "a genericOAuth provider with discovery or JWKS" },
          serverFile,
        ),
      );
    }
    if (!/GROK_PROVIDERS\.map/.test(objectAfter(server, "accountLinking"))) {
      problems.push(
        failure(
          {
            ...OAUTH_EMAIL,
            problem: "broker providers no longer in accountLinking.trustedProviders",
          },
          serverFile,
        ),
      );
    }
    expect(problems).toEqual([]);
  });
});
