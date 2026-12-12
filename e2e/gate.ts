import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { exportJWK, generateKeyPair, importJWK, SignJWT, type JWK } from "jose";

/**
 * A stand-in for the Grok gate, so a journey can sign in with a proven email the way a
 * real viewer does: the gate vouches for the email, and the account is made confirmed
 * (src/lib/auth/gate-identity.server.ts). Admin rights need a confirmed email, and a
 * password sign-up with mail off never confirms one.
 *
 * Global setup makes a fresh key each run and serves its public half where the app looks
 * for it; the preview server is pointed here with GROK_GATE_ORIGIN (playwright.config.ts).
 * It runs only for the local preview, or when E2E_GATE_PORT names a port for a preview
 * started by hand with that GROK_GATE_ORIGIN. A deployment never trusts it.
 */

export const GATE_PORT = Number(process.env.E2E_GATE_PORT || 8098);
export const GATE_ORIGIN = `http://127.0.0.1:${GATE_PORT}`;
const KEY_ENV = "E2E_GATE_KEY";

export function gateRuns(): boolean {
  return !process.env.E2E_BASE_URL || Boolean(process.env.E2E_GATE_PORT);
}

/** Playwright global setup: start the stand-in gate. Returns the teardown. */
export default async function startGate(): Promise<(() => Promise<void>) | undefined> {
  if (!gateRuns()) return undefined;
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  // A new key id each run: a preview server left up keeps the last run's key for minutes,
  // and fetches the key again only for an id it hasn't seen.
  const kid = `e2e-${randomUUID()}`;
  const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid, alg: "EdDSA" }] });
  // Workers start after global setup and inherit its environment.
  process.env[KEY_ENV] = JSON.stringify({ ...(await exportJWK(privateKey)), kid });
  const server = createServer((req, res) => {
    if (req.url === "/__gate/identity-key") {
      res.writeHead(200, { "content-type": "application/json" }).end(jwks);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", (error) =>
      reject(new Error(`the stand-in gate could not listen on ${GATE_PORT}; set E2E_GATE_PORT: ${error.message}`)),
    );
    server.listen(GATE_PORT, "127.0.0.1", resolve);
  });
  return () => new Promise<void>((resolve) => server.close(() => resolve()));
}

/**
 * The audience the server checks (gateTokenAudience in src/lib/auth/gate-identity.server.ts):
 * "preview" without GROK_PROJECT_ID, else app:<id>. The preview Playwright starts inherits
 * this shell's GROK_PROJECT_ID, so reading it here keeps the two in step. A preview started
 * by hand must have the same GROK_PROJECT_ID (or none) as the shell running the journeys.
 */
function gateAudience(): string {
  const project = process.env.GROK_PROJECT_ID?.trim();
  return project ? `app:${project}` : "preview";
}

/** A gate identity token for this email, as the x-grok-identity header carries it. */
export async function gateToken(sub: string, email: string): Promise<string> {
  const raw = process.env[KEY_ENV];
  if (!raw) throw new Error("the stand-in gate is not running (see e2e/gate.ts)");
  const jwk = JSON.parse(raw) as JWK;
  const key = await importJWK(jwk, "EdDSA");
  return new SignJWT({ email, name: sub })
    .setProtectedHeader({ alg: "EdDSA", kid: jwk.kid })
    .setSubject(sub)
    .setIssuer(GATE_ORIGIN)
    .setAudience(gateAudience())
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);
}
