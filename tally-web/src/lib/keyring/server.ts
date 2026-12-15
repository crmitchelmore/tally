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

// Convex independently checks the ID token, Tally audience and link on each data request.
// Check the live grant too so a revoked Keyring session stops API access immediately.
export async function activeKeyring() {
  if (!settings()) return null;
  const session = await browserSession(
    (await cookies()).get(sessionName)?.value,
  );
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
