import { registrationReady } from "@/lib/keyring/readiness";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { api } from "../../../../../convex/_generated/api";
import { begin, exchange, revoke } from "@/lib/keyring/oidc";
import { activeKeyring, database } from "@/lib/keyring/server";
import {
  settings,
  flowName,
  pendingName,
  sessionName,
  cookieOptions,
  seal,
  unseal,
  browserSession,
} from "@/lib/keyring/session";

export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};
const response = (data: object, status = 200) =>
  NextResponse.json(data, { headers, status });
type Context = { params: Promise<{ action: string }> };
function clear(res: NextResponse, name: string) {
  res.cookies.set(name, "", { ...cookieOptions, maxAge: 0 });
}

async function originalAccount(id: string) {
  const user = await (await clerkClient()).users.getUser(id);
  const primary = user.primaryEmailAddress;
  if (
    user.banned ||
    user.locked ||
    !primary ||
    primary.verification?.status !== "verified"
  )
    throw new Error("Original account unavailable");
  return primary.emailAddress.toLowerCase();
}

async function handle(req: NextRequest, { params }: Context) {
  const { action } = await params;
  const config = settings();
  const enabled = !!config && new URL(req.url).origin === config.origin;
  if (action === "logout" && req.method === "POST") {
    const origin = new URL(req.url).origin;
    if (req.headers.get("origin") !== origin)
      return response({ error: "Same-origin request required" }, 403);
    const res = NextResponse.redirect(new URL("/", origin), {
      status: 303,
      headers,
    });
    for (const name of [sessionName, pendingName, flowName]) clear(res, name);
    if (enabled) {
      const session = await browserSession(req.cookies.get(sessionName)?.value);
      if (session) await revoke(config, session.access).catch(() => undefined);
    }
    return res;
  }
  if (action === "session" && req.method === "GET" && !enabled)
    return response({ enabled: false });
  if (!enabled) return response({ error: "Unavailable" }, 404);
  const redirect = (path: string) =>
    NextResponse.redirect(new URL(path, config.origin), {
      status: 303,
      headers,
    });
  if (req.method === "POST" && req.headers.get("origin") !== config.origin)
    return response({ error: "Same-origin request required" }, 403);
  const legacy = await auth();
  const legacyId = legacy.userId;
  // Linking and failed callbacks do not establish Tally web sessions.
  let unusedAccess: string | undefined;
  try {
    if (action === "session" && req.method === "GET") {
      if (legacyId) {
        const token = await legacy.getToken();
        const pending = await unseal(
          config,
          pendingName,
          req.cookies.get(pendingName)?.value,
        );
        const profile = token
          ? await database(token).query(api.users.currentAccount, {})
          : null;
        const confirm =
          pending?.legacy === legacyId && pending.sid === legacy.sessionId;
        const pilot =
          process.env.KEYRING_MIGRATION_OWNER_EMAIL?.trim().toLowerCase();
        const available =
          !!profile?.linked ||
          confirm ||
          ((!pilot || (await originalAccount(legacyId)) === pilot) &&
            (await registrationReady()));
        return response({
          enabled: available,
          linked: profile?.linked,
          pending: confirm,
        });
      }
      const session = await activeKeyring();
      if (!session) return response({ enabled: await registrationReady() });
      const profile = await database(session.token).query(
        api.users.currentAccount,
        {},
      );
      if (profile.account !== session.userId)
        throw new Error("Account mismatch");
      return response({
        enabled: true,
        profile: { name: profile.name, email: profile.email },
        expires: session.expires,
      });
    }
    if ((action === "login" || action === "link") && req.method === "POST") {
      const linking = action === "link";
      if (linking && !legacyId) return redirect("/sign-in");
      if (!linking && legacyId) return redirect("/app/settings");
      const { url, nonce, verifier, state } = await begin(config);
      if (linking && legacyId) {
        await originalAccount(legacyId);
        const token = await legacy.getToken();
        if (!token) throw new Error("No current session");
        await database(token).mutation(api.users.prepareKeyringLink, { nonce });
      }
      const res = NextResponse.redirect(url, { status: 303, headers });
      clear(res, pendingName);
      const prior = await browserSession(req.cookies.get(sessionName)?.value);
      unusedAccess = prior?.access;
      clear(res, sessionName);
      res.cookies.set(
        flowName,
        await seal(
          config,
          flowName,
          {
            nonce,
            verifier,
            state,
            legacy: legacyId ?? "",
            sid: legacy.sessionId ?? "",
          },
          300,
        ),
        { ...cookieOptions, maxAge: 300 },
      );
      return res;
    }
    if (action === "callback" && req.method === "GET") {
      const flow = await unseal(
        config,
        flowName,
        req.cookies.get(flowName)?.value,
      );
      if (
        !flow ||
        typeof flow.state !== "string" ||
        typeof flow.nonce !== "string" ||
        typeof flow.verifier !== "string" ||
        flow.legacy !== (legacyId ?? "") ||
        flow.sid !== (legacy.sessionId ?? "")
      )
        throw new Error("Login session changed");
      const identity = await exchange(config, req.nextUrl.search, {
        state: flow.state,
        nonce: flow.nonce,
        verifier: flow.verifier,
      });
      unusedAccess = identity.access;
      const db = database(identity.token);
      if (legacyId) {
        if ((await originalAccount(legacyId)) !== identity.email)
          throw new Error("Account mismatch");
        const res = redirect("/app/settings?keyring=confirm");
        clear(res, flowName);
        res.cookies.set(
          pendingName,
          await seal(
            config,
            pendingName,
            {
              token: identity.token,
              legacy: legacyId,
              sid: legacy.sessionId!,
              email: identity.email,
            },
            180,
          ),
          { ...cookieOptions, maxAge: 180 },
        );
        return res;
      }
      const profile = await db.query(api.users.currentAccount, {});
      if (
        !profile.linked ||
        (await originalAccount(profile.account)) !== identity.email
      )
        throw new Error("Existing link required");
      const res = redirect("/app");
      clear(res, flowName);
      const { subject, token, access, ttl } = identity;
      res.cookies.set(
        sessionName,
        await seal(
          config,
          sessionName,
          { subject, token, access, account: profile.account },
          ttl,
        ),
        { ...cookieOptions, maxAge: ttl },
      );
      unusedAccess = undefined;
      return res;
    }
    if (action === "confirm" && req.method === "POST" && legacyId) {
      const pending = await unseal(
        config,
        pendingName,
        req.cookies.get(pendingName)?.value,
      );
      if (
        !pending ||
        pending.legacy !== legacyId ||
        pending.sid !== legacy.sessionId ||
        typeof pending.token !== "string" ||
        pending.email !== (await originalAccount(legacyId))
      )
        throw new Error("Confirmation expired");
      const link = await database(pending.token).mutation(
        api.users.finishKeyringLink,
        { account: legacyId },
      );
      if (link.account !== legacyId) throw new Error("Account mismatch");
      const res = redirect("/app/settings?keyring=linked");
      clear(res, pendingName);
      return res;
    }
    if (action === "cancel" && req.method === "POST") {
      const res = redirect("/app/settings");
      clear(res, pendingName);
      clear(res, flowName);
      return res;
    }
    return response({ error: "Not found" }, 404);
  } catch {
    if (action === "session") return response({ enabled: true }, 401);
    const res = redirect(
      legacyId ? "/app/settings?keyring=failed" : "/sign-in?keyring=unlinked",
    );
    clear(res, flowName);
    clear(res, pendingName);
    return res;
  } finally {
    if (unusedAccess) await revoke(config, unusedAccess).catch(() => undefined);
  }
}
export { handle as GET, handle as POST };
