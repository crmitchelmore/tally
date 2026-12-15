import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { issuer } from "./session";
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  user: vi.fn(),
  ticket: vi.fn(),
  original: vi.fn(),
  current: vi.fn(),
  prepare: vi.fn(),
  link: vi.fn(),
  exchange: vi.fn(),
  begin: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.session,
  clerkClient: async () => ({
    users: { getUser: mocks.user },
    signInTokens: { createSignInToken: mocks.ticket },
  }),
}));
vi.mock("./server", () => ({
  database: (token: string) => {
    if (token === "legacy")
      return { query: mocks.original, mutation: mocks.prepare };
    if (token === "issued")
      return { query: mocks.current, mutation: mocks.link };
    throw Error("Unknown credential");
  },
}));
vi.mock("./oidc", () => ({ begin: mocks.begin, exchange: mocks.exchange }));
import { GET, POST } from "../../app/auth/keyring/native/route";

const origin = "https://tally.example",
  endpoint = origin + "/auth/keyring/native";
const send = async (body: object, original = true, extra = {}) =>
  POST(
    new Request(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(original ? { authorization: "Bearer legacy" } : {}),
        ...extra,
      },
      body: JSON.stringify(body),
    }),
  );
const start = async (original = true) => {
  const result = await send({ action: "start" }, original);
  expect(result.status).toBe(200);
  expect(result.headers.has("set-cookie")).toBe(false);
  const { transaction } = await result.json();
  return {
    action: "finish",
    transaction,
    callback:
      origin +
      "/auth/keyring/callback?" +
      new URLSearchParams({ code: "test", state: "state", iss: issuer }),
  };
};
const user = {
  id: "old",
  banned: false,
  locked: false,
  twoFactorEnabled: false,
  primaryEmailAddress: {
    emailAddress: "user@example.com",
    verification: { status: "verified" },
  },
};
beforeEach(() => {
  for (const [key, value] of Object.entries({
    KEYRING_ENABLED: "true",
    KEYRING_NATIVE_ENABLED: "true",
    KEYRING_NATIVE_LOGIN: "true",
    KEYRING_MIGRATION_USERS: "old",
    KEYRING_CLIENT_ID: "clt_1234567890123456",
    KEYRING_CLIENT_SECRET: "s".repeat(45),
    KEYRING_APP_ORIGIN: origin,
  }))
    vi.stubEnv(key, value);
  mocks.session.mockResolvedValue({ userId: "old", sessionId: "sid" });
  mocks.original.mockResolvedValue({ account: "old", linked: false });
  mocks.user.mockResolvedValue(user);
  mocks.begin.mockResolvedValue({
    state: "state",
    nonce: "nonce",
    verifier: "never expose",
    url: new URL(issuer + "/authorize"),
  });
  mocks.exchange.mockResolvedValue({
    email: "user@example.com",
    token: "issued",
    ttl: 300,
  });
  mocks.link.mockResolvedValue({ account: "old" });
  mocks.current.mockResolvedValue({ account: "old", linked: true });
  mocks.ticket.mockResolvedValue({ token: "short-lived" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
it("keeps app access closed unless separately enabled and rejects browser requests", async () => {
  expect((await send({ action: "start" }, true, { origin })).status).toBe(403);
  vi.stubEnv("KEYRING_MIGRATION_USERS", "someoneelse");
  expect((await send({ action: "start" })).status).toBe(401);
  vi.stubEnv("KEYRING_NATIVE_LOGIN", "false");
  expect((await send({ action: "start" }, false)).status).toBe(401);
  vi.stubEnv("KEYRING_NATIVE_ENABLED", "false");
  expect(await GET(new Request(endpoint)).json()).toEqual({
    enabled: false,
    login: false,
  });
  expect((await send({ action: "start" })).status).toBe(404);
  expect(mocks.begin).not.toHaveBeenCalled();
});
it("requires the same verified original account and final explicit confirmation", async () => {
  const tx = await start();
  expect(mocks.prepare).toHaveBeenCalledOnce();
  expect(
    (await send({ ...tx, callback: tx.callback + "&state=x" })).status,
  ).toBe(401);
  expect((await send(tx, false)).status).toBe(401);
  mocks.session.mockResolvedValueOnce({ userId: "old", sessionId: "changed" });
  expect((await send(tx)).status).toBe(401);
  expect(mocks.exchange).not.toHaveBeenCalled();
  mocks.exchange.mockResolvedValueOnce({
    email: "other@example.com",
    token: "issued",
    ttl: 300,
  });
  expect((await send(tx)).status).toBe(401);
  const result = await (await send(tx)).json();
  expect(Object.keys(result).sort()).toEqual(["email", "transaction"]);
  expect(mocks.link).not.toHaveBeenCalled();
  const confirm = { action: "confirm", transaction: result.transaction };
  mocks.session.mockResolvedValueOnce({ userId: "old", sessionId: "other" });
  expect((await send(confirm)).status).toBe(401);
  expect(await (await send(confirm)).json()).toEqual({ linked: true });
  mocks.original.mockResolvedValueOnce({ account: "old", linked: true });
  expect((await send(confirm)).status).toBe(401);
  expect(mocks.link).toHaveBeenCalledOnce();
  expect(mocks.ticket).not.toHaveBeenCalled();
});
it("issues a short Clerk handoff only for a linked, matching account with no second factor", async () => {
  const tx = await start(false);
  mocks.current.mockResolvedValueOnce({ account: "old", linked: false });
  expect((await send(tx, false)).status).toBe(401);
  for (const diff of [
    { id: "other" },
    { twoFactorEnabled: true },
    { locked: true },
    { banned: true },
    { primaryEmailAddress: null },
  ]) {
    mocks.user.mockResolvedValueOnce({ ...user, ...diff });
    expect((await send(tx, false)).status).toBe(401);
  }
  expect(mocks.ticket).not.toHaveBeenCalled();
  expect(await (await send(tx, false)).json()).toEqual({
    ticket: "short-lived",
  });
  expect(mocks.ticket).toHaveBeenCalledWith({
    userId: "old",
    expiresInSeconds: 30,
  });
  expect(mocks.prepare).not.toHaveBeenCalled();
});
