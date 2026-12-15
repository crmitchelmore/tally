import { cookies } from "next/headers";
import { ConvexHttpClient } from "convex/browser";
import { browserSession, issuer, sessionName, settings } from "./session";

export function database(token: string) {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url || !token) throw new Error("Missing backend configuration");
  const db = new ConvexHttpClient(url);
  db.setAuth(token);
  return db;
}

// Next gives each request its own cookie store. Share in-flight work only
// within that request, including when several dashboard queries run at once.
const checks = new WeakMap<
  object,
  {
    value: string;
    result: ReturnType<typeof validateGrant>;
  }
>();

// Convex independently checks the ID token, Tally audience and link on each data request.
// Check the live grant too so a revoked Keyring session stops API access immediately.
export async function activeKeyring() {
  if (!settings()) return null;
  const store = await cookies();
  const value = store.get(sessionName)?.value;
  if (!value) return null;
  const prior = checks.get(store);
  if (prior?.value === value) return prior.result;
  const result = validateGrant(value);
  checks.set(store, { value, result });
  return result;
}

async function validateGrant(value: string) {
  const session = await browserSession(value);
  if (!session) return null;
  try {
    const response = await fetch(issuer + "/api/auth/oauth2/userinfo", {
      headers: { Authorization: "Bearer " + session.access },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || (await response.json()).sub !== session.subject)
      return null;
    return session;
  } catch {
    return null;
  }
}
