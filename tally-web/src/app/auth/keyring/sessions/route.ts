import { auth, clerkClient } from "@clerk/nextjs/server";
import { createHash } from "node:crypto";
import { api } from "../../../../../convex/_generated/api";
import { activeKeyring, database } from "@/lib/keyring/server";
import { settings, issuer } from "@/lib/keyring/session";

const reply = (value: object, status = 200) =>
  Response.json(value, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
const unavailable = (status: number) =>
  reply({ error: "Refresh sessions and try again." }, status);
const tag = (id: string) =>
  createHash("sha256")
    .update("tally:session:" + id)
    .digest("base64url");

type Decision = { current: string; target: string };
function decision(value: unknown): value is Decision {
  return (
    !!value &&
    typeof value === "object" &&
    "current" in value &&
    "target" in value &&
    typeof value.current === "string" &&
    typeof value.target === "string" &&
    /^[\w-]{43}$/.test(value.current) &&
    /^(others|[\w-]{43})$/.test(value.target)
  );
}

async function clerkSessions(
  userId: string,
  sessionId: string,
  change?: Decision,
) {
  const service = (await clerkClient()).sessions;
  const rows = new Map<
    string,
    Awaited<ReturnType<typeof service.getSession>>
  >();
  let offset = 0;
  while (true) {
    const { data, totalCount } = await service.getSessionList({
      userId,
      status: "active",
      limit: 100,
      offset,
    });
    for (const s of data) {
      if (
        s.userId === userId &&
        s.status === "active" &&
        s.expireAt > Date.now()
      )
        rows.set(s.id, s);
    }
    offset += data.length;
    if (offset >= totalCount) break;
    if (!data.length) return unavailable(503);
  }
  if (!rows.has(sessionId)) return unavailable(401);
  if (change) {
    if (change.current !== tag(sessionId)) return unavailable(409);
    const targets = [...rows.keys()].filter(
      (id) =>
        id !== sessionId &&
        (change.target === "others" || change.target === tag(id)),
    );
    if (!targets.length) return unavailable(409);
    // Clerk revokes individually. A failure can be partial. The client reloads the list.
    for (const id of targets) await service.revokeSession(id);
    return reply({ ok: true });
  }
  const sessions = [...rows.values()]
    .map((s) => {
      const activity = s.latestActivity;
      const os = activity?.deviceType;
      const browser = activity?.browserName;
      const device =
        os &&
        /^(iPhone|iPad|Android|Windows|Mac|macOS|Linux|Chrome OS)$/.test(os)
          ? os
          : activity?.isMobile
            ? "Mobile"
            : "Unknown device";
      return {
        id: tag(s.id),
        current: s.id === sessionId,
        device,
        client:
          browser &&
          /^(Safari|Chrome|Firefox|Edge|Mobile Safari|Opera)$/.test(browser)
            ? browser
            : null,
        signedIn: s.createdAt || null,
        lastActive: s.lastActiveAt || null,
        expires: s.expireAt,
      };
    })
    .sort((a, b) => Number(b.current) - Number(a.current));
  return reply({ provider: "clerk", sessions });
}

async function handle(req: Request) {
  const url = new URL(req.url);
  if (
    req.headers.has("authorization") ||
    (req.headers.has("sec-fetch-site") &&
      req.headers.get("sec-fetch-site") !== "same-origin")
  )
    return unavailable(403);
  let change: Decision | undefined;
  if (req.method === "POST") {
    if (
      req.headers.get("origin") !== url.origin ||
      req.headers.get("content-type") !== "application/json"
    )
      return unavailable(403);
    const value = await req.json().catch(() => null);
    if (!decision(value)) return unavailable(400);
    change = value;
  }
  try {
    const { userId, sessionId } = await auth();
    if (userId) {
      if (!sessionId || url.search !== "?provider=clerk")
        return unavailable(409);
      return await clerkSessions(userId, sessionId, change);
    }
    const config = settings();
    if (
      !config ||
      url.origin !== config.origin ||
      url.search !== "?provider=keyring"
    )
      return unavailable(401);
    const session = await activeKeyring();
    if (!session) return unavailable(401);
    const profile = await database(session.token).query(
      api.users.currentAccount,
      {},
    );
    if (!profile.linked || profile.account !== session.userId)
      return unavailable(403);
    const basic = Buffer.from(
      config.clientId + ":" + encodeURIComponent(config.secret),
    ).toString("base64");
    const result = await fetch(issuer + "/api/web-grants", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Basic " + basic,
      },
      body: JSON.stringify({
        access: session.access,
        subject: session.subject,
        current: change?.current,
        target: change?.target,
      }),
    });
    if (!result.ok) return unavailable(result.status === 409 ? 409 : 503);
    if (change) return reply({ ok: true });
    const { sessions } = await result.json();
    return reply({ provider: "keyring", sessions });
  } catch {
    return unavailable(503);
  }
}

export { handle as GET, handle as POST };
