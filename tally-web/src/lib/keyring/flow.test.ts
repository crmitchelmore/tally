/// <reference types="vite/client" />
import { describe, it, expect, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { convexTest } from "convex-test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import schema from "../../../convex/schema";
import { api } from "../../../convex/_generated/api";
import {
  browserSession,
  flowName,
  issuer,
  pendingName,
  sessionName,
} from "./session";

vi.mock("../../../convex/keyringAudience", () => ({
  keyringAudience: () => "clt_1234567890123456",
}));
const modules = import.meta.glob("../../../convex/**/*.{ts,js}");
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  database: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({ users: { getUser: mocks.user } }),
}));
vi.mock("./server", () => ({
  database: mocks.database,
  activeKeyring: async () => null,
}));
import { GET, POST } from "../../app/auth/keyring/[action]/route";
const origin = "https://tally.example";
const clientId = "clt_1234567890123456";
const action = async (
  name: string,
  cookies: Record<string, string> = {},
  search = "",
  method = "POST",
  requestOrigin = origin,
) => {
  const request = new NextRequest(origin + "/auth/keyring/" + name + search, {
    method,
    headers: { origin: requestOrigin },
  });
  for (const [k, v] of Object.entries(cookies)) request.cookies.set(k, v);
  return (method === "GET" ? GET : POST)(request, {
    params: Promise.resolve({ action: name }),
  });
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
describe("Tally web account continuity", () => {
  it("clears secondary cookies on same-origin logout even when registration is offline", async () => {
    vi.stubEnv("KEYRING_ENABLED", "false");
    const result = await action("logout");
    for (const name of [pendingName, sessionName, flowName])
      expect(result.cookies.get(name)?.value).toBe("");
    expect(
      (await action("logout", {}, "", "POST", "https://other.example")).status,
    ).toBe(403);
  });
  it("keeps the release disabled without an explicit flag and exact callback host", async () => {
    vi.stubEnv("KEYRING_ENABLED", "false");
    expect((await action("login")).status).toBe(404);
    expect(await (await action("session", {}, "", "GET")).json()).toEqual({
      enabled: false,
    });
  });
  it("checks signed OIDC, binds to the same original session, confirms explicitly and signs in to the existing record", async () => {
    vi.stubEnv("KEYRING_ENABLED", "true");
    vi.stubEnv("KEYRING_CLIENT_ID", clientId);
    vi.stubEnv("KEYRING_CLIENT_SECRET", "test-only".repeat(5));
    vi.stubEnv("KEYRING_APP_ORIGIN", origin);
    const t = convexTest(schema, modules);
    const old = t.withIdentity({
      issuer: "https://clerk.tally-tracker.app",
      subject: "old",
    });
    const account = await old.mutation(api.users.create, {
      clerkId: "old",
      email: "test@example.com",
      name: "Test",
    });
    const legacy = {
      userId: "old",
      sessionId: "same-session",
      getToken: async () => "fixture-clerk",
    };
    mocks.auth.mockResolvedValue(legacy);
    mocks.user.mockResolvedValue({
      primaryEmailAddress: {
        emailAddress: "test@example.com",
        verification: { status: "verified" },
      },
    });
    let nonce = "",
      issued = "",
      email = "test@example.com";
    mocks.database.mockImplementation((token: string) => {
      if (token === "fixture-clerk") return old;
      if (!issued || token !== issued) throw Error("Credential mismatch");
      return t.withIdentity({ issuer, subject: "new", nonce });
    });
    const key = await generateKeyPair("RS256");
    const jwk = {
      ...(await exportJWK(key.publicKey)),
      kid: "test",
      alg: "RS256",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const dest = new URL(url instanceof Request ? url.url : url);
        if (dest.origin !== issuer) throw Error("Unplanned outbound request");
        switch (dest.pathname) {
          case "/.well-known/openid-configuration":
            return Response.json({
              issuer,
              authorization_endpoint: issuer + "/authorize",
              token_endpoint: issuer + "/token",
              jwks_uri: issuer + "/keys",
              userinfo_endpoint: issuer + "/userinfo",
              response_types_supported: ["code"],
              id_token_signing_alg_values_supported: ["RS256"],
              subject_types_supported: ["public"],
              authorization_response_iss_parameter_supported: true,
            });
          case "/keys":
            return Response.json({ keys: [jwk] });
          case "/token": {
            issued = await new SignJWT({
              nonce,
              auth_time: Math.floor(Date.now() / 1000),
            })
              .setProtectedHeader({ kid: "test", alg: "RS256" })
              .setIssuedAt()
              .setIssuer(issuer)
              .setSubject("new")
              .setAudience(clientId)
              .setExpirationTime("10m")
              .sign(key.privateKey);
            return Response.json({
              access_token: "fixture-access",
              token_type: "Bearer",
              expires_in: 600,
              id_token: issued,
            });
          }
          case "/userinfo":
            return Response.json({ sub: "new", email, email_verified: true });
          default:
            throw Error("Unexpected endpoint");
        }
      }),
    );
    async function start(which: "login" | "link") {
      const response = await action(which);
      const target = new URL(response.headers.get("location")!);
      expect(target.pathname).toBe("/authorize");
      expect(target.searchParams.get("code_challenge_method")).toBe("S256");
      nonce = target.searchParams.get("nonce")!;
      const cookies = { [flowName]: response.cookies.get(flowName)!.value };
      const query =
        "?" +
        new URLSearchParams({
          iss: issuer,
          state: target.searchParams.get("state")!,
          code: "test",
        });
      return () => action("callback", cookies, query, "GET");
    }
    expect(
      (await action("link", {}, "", "POST", "https://other.test")).status,
    ).toBe(403);
    const switchAccount = await start("link");
    mocks.auth.mockResolvedValueOnce({ ...legacy, sessionId: "changed" });
    expect((await switchAccount()).headers.get("location")).toContain("failed");
    const mismatch = await start("link");
    email = "different@example.com";
    expect((await mismatch()).headers.get("location")).toContain("failed");
    email = "test@example.com";
    const callback = await start("link");
    const pending = await callback();
    expect(pending.headers.get("location")).toContain("keyring=confirm");
    expect((await old.query(api.users.currentAccount, {})).linked).toBe(false);
    const proof = { [pendingName]: pending.cookies.get(pendingName)!.value };
    const gate = await import("./readiness");
    const blocked = vi
      .spyOn(gate, "registrationReady")
      .mockResolvedValue(false);
    expect(
      await (await action("session", proof, "", "GET")).json(),
    ).toMatchObject({ enabled: true, pending: true });
    expect((await action("confirm", proof)).headers.get("location")).toContain(
      "keyring=linked",
    );
    expect((await action("confirm", proof)).headers.get("location")).toContain(
      "failed",
    );
    expect(await (await action("session", {}, "", "GET")).json()).toMatchObject(
      { enabled: true, linked: true },
    );
    blocked.mockRestore();
    mocks.auth.mockResolvedValue({ userId: null, sessionId: null });
    const signedIn = await (await start("login"))();
    expect(signedIn.headers.get("location")).toBe(origin + "/app");
    const session = signedIn.cookies.get(sessionName)!;
    expect(session.httpOnly && session.secure).toBe(true);
    const linked = await browserSession(session.value);
    expect(linked?.userId).toBe("old");
    expect(
      (await old.query(api.users.getByClerkId, { clerkId: "old" }))?.id,
    ).toBe(account.id);
    expect(
      await t.run(async (c) => (await c.db.query("users").collect()).length),
    ).toBe(1);
  });
});
