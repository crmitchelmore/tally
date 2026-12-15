import { registrationReady } from "@/lib/keyring/readiness";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { api } from "../../../../../convex/_generated/api";
import { database } from "@/lib/keyring/server";
import { settings, seal, unseal, issuer } from "@/lib/keyring/session";
import { offerMigration } from "@/lib/keyring/offer";
import { beginNative, exchange } from "@/lib/keyring/oidc";

export const dynamic = "force-dynamic";
const reply = (body: object, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
// Bound anonymous work per warm instance before OIDC setup and sealing.
// The authoritative mail, proof and IP limits also apply at Keyring.
// Only trust the platform-injected address on Vercel. Keep no raw addresses.
const attempts = new Map<string, number>();
let minute = -1;
let starts = 0;
function admitStart(req: Request, secret: string) {
  const now = Math.floor(Date.now() / 60_000);
  if (minute !== now) {
    minute = now;
    starts = 0;
    attempts.clear();
  }
  if (starts >= 240) return false;
  const address =
    process.env.VERCEL === "1"
      ? req.headers.get("x-vercel-forwarded-for")
      : null;
  const bucket = address && isIP(address) ? address : "unknown";
  const id = createHmac("sha256", secret)
    .update("native-start:" + now + ":" + bucket)
    .digest("hex");
  const used = attempts.get(id) ?? 0;
  if (used >= 12) return false;
  attempts.set(id, used + 1);
  starts++;
  return true;
}
function configuration(req: Request) {
  const config = settings();
  if (
    !config ||
    config.origin !== new URL(req.url).origin ||
    process.env.KEYRING_NATIVE_ENABLED !== "true"
  )
    return null;
  return config;
}
export async function GET(req: Request) {
  const enabled = !!configuration(req) && (await registrationReady());
  return reply({
    enabled,
    login: enabled && process.env.KEYRING_NATIVE_LOGIN === "true",
  });
}

async function original(account: string) {
  const user = await (await clerkClient()).users.getUser(account);
  const email = user.primaryEmailAddress;
  if (
    user.banned ||
    user.locked ||
    user.id !== account ||
    !email ||
    email.verification?.status !== "verified"
  )
    throw Error("Original account unavailable");
  return {
    email: email.emailAddress.toLowerCase(),
    mfa: user.twoFactorEnabled,
  };
}

// The original signed-in session must still own the same account at
// start, review and confirmation. Anonymous login can only use a completed link.
export async function POST(req: Request) {
  const config = configuration(req);
  if (!config) return reply({ enabled: false }, 404);
  if (
    ["origin", "cookie", "sec-fetch-site"].some((h) => req.headers.has(h)) ||
    req.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    Number(req.headers.get("content-length")) > 8192
  )
    return reply({ error: "Invalid request" }, 403);
  try {
    const raw = await req.text();
    if (raw.length > 8192) throw Error();
    const { action, transaction, callback } = JSON.parse(raw);
    if (!["start", "finish", "confirm"].includes(action)) throw Error();
    if (action === "start" && !admitStart(req, config.secret)) {
      const res = reply({ error: "Please wait before trying again." }, 429);
      res.headers.set(
        "Retry-After",
        String(60 - (Math.floor(Date.now() / 1000) % 60)),
      );
      return res;
    }
    const bearer = req.headers.get("authorization");
    const legacy = bearer?.startsWith("Bearer ") ? await auth() : null;
    const account = legacy?.userId ?? "";
    const sid = legacy?.sessionId ?? "";
    if (bearer && (!account || !sid)) throw Error();
    const linking = !!account;
    if (!linking && process.env.KEYRING_NATIVE_LOGIN !== "true") throw Error();
    const owner = linking ? await original(account) : null;
    if (
      linking &&
      !(await offerMigration(
        req,
        account,
        true,
        () => database(bearer!.slice(7)).query(api.users.currentAccount, {}),
        owner?.email,
      ))
    )
      throw Error();
    if (action === "start") {
      const { url, nonce, state, verifier } = await beginNative(config);
      if (linking)
        await database(bearer!.slice(7)).mutation(
          api.users.prepareKeyringLink,
          { nonce },
        );
      return reply({
        authorization: url.href,
        transaction: await seal(
          config,
          "native-start",
          { nonce, state, verifier, account, sid },
          300,
        ),
      });
    }
    if (typeof transaction !== "string") throw Error();
    if (action === "confirm" && owner) {
      const p = await unseal(config, "native-link", transaction);
      if (
        !p ||
        p.account !== account ||
        p.sid !== sid ||
        p.email !== owner.email ||
        typeof p.token !== "string"
      )
        throw Error();
      const linked = await database(p.token).mutation(
        api.users.finishKeyringLink,
        { account },
      );
      if (linked.account !== account) throw Error();
      return reply({ linked: true });
    }
    if (action !== "finish" || typeof callback !== "string") throw Error();
    const tx = await unseal(config, "native-start", transaction);
    const url = new URL(callback);
    if (
      !tx ||
      tx.account !== account ||
      tx.sid !== sid ||
      typeof tx.state !== "string" ||
      typeof tx.nonce !== "string" ||
      typeof tx.verifier !== "string" ||
      url.origin + url.pathname !== config.redirectUri ||
      url.username ||
      url.password ||
      url.hash ||
      url.searchParams.size !== 3 ||
      url.searchParams.get("state") !== tx.state ||
      url.searchParams.get("iss") !== issuer ||
      !url.searchParams.get("code")
    )
      throw Error();
    const identity = await exchange(config, url.search, {
      state: tx.state,
      nonce: tx.nonce,
      verifier: tx.verifier,
    });
    if (owner) {
      if (owner.email !== identity.email) throw Error();
      return reply({
        email: identity.email,
        transaction: await seal(
          config,
          "native-link",
          { account, sid, email: identity.email, token: identity.token },
          Math.min(identity.ttl, 180),
        ),
      });
    }
    // Convex resolves only an existing Keyring subject binding. Never find
    // or create a Clerk user by email or override a second factor.
    const linked = await database(identity.token).query(
      api.users.currentAccount,
      {},
    );
    if (!linked.linked) throw Error();
    const user = await original(linked.account);
    if (user.mfa !== false || user.email !== identity.email) throw Error();
    const handoff = await (
      await clerkClient()
    ).signInTokens.createSignInToken({
      userId: linked.account,
      expiresInSeconds: 30,
    });
    return reply({ ticket: handoff.token });
  } catch {
    return reply({ error: "Continue with your original Tally sign-in." }, 401);
  }
}
