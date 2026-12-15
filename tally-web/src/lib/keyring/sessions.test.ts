import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/auth/keyring/sessions/route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getSessionList: vi.fn(),
  revokeSession: vi.fn(),
  activeKeyring: vi.fn(),
  query: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({ sessions: mocks }),
}));
vi.mock("./server", () => ({
  database: () => ({ query: mocks.query }),
  activeKeyring: mocks.activeKeyring,
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const origin = "https://tally.example";
const sessions = (provider: string, change?: object, from = origin) => {
  const request = new Request(
    origin + "/auth/keyring/sessions?provider=" + provider,
    {
      method: change ? "POST" : "GET",
      headers: { origin: from, "Content-Type": "application/json" },
      body: change && JSON.stringify(change),
    },
  );
  return change ? POST(request) : GET(request);
};

it("scopes Clerk revocation to active sessions, including paginated mobile devices", async () => {
  const current = {
    id: "s_current",
    status: "active",
    userId: "u1",
    expireAt: Date.now() + 60000,
    latestActivity: {
      isMobile: true,
      ipAddress: "private",
      browserName: "private",
      deviceType: "private",
    },
  };
  const other = { ...current, id: "s_mobile" };
  mocks.auth.mockResolvedValue({ userId: "u1", sessionId: current.id });
  mocks.getSessionList.mockImplementation(
    async ({ offset, userId, status }) => {
      expect([userId, status]).toEqual(["u1", "active"]);
      return {
        data: offset
          ? [other]
          : [
              current,
              { ...other, id: "s_foreign", userId: "u2" },
              { ...other, id: "s_expired", expireAt: 1 },
              { ...other, id: "s_ended", status: "revoked" },
            ],
        totalCount: 5,
      };
    },
  );
  const result = await sessions("clerk");
  expect(result.headers.get("cache-control")).toContain("no-store");
  const data = await result.json();
  expect(JSON.stringify(data)).not.toMatch(
    /private|s_current|s_mobile|s_foreign|s_ended/,
  );
  expect(data.sessions).toMatchObject([{ current: true }, { current: false }]);
  const [a, b] = data.sessions;
  const revoke = { current: a.id, target: b.id };
  expect(
    (await sessions("clerk", revoke, "https://wrong.example")).status,
  ).toBe(403);
  expect(
    (await sessions("clerk", { current: a.id, target: a.id })).status,
  ).toBe(409);
  expect(
    (await sessions("clerk", { current: b.id, target: "others" })).status,
  ).toBe(409);
  expect((await sessions("keyring", revoke)).status).toBe(409);
  expect(mocks.revokeSession).not.toHaveBeenCalled();
  expect((await sessions("clerk", revoke)).ok).toBe(true);
  expect(mocks.revokeSession).toHaveBeenCalledWith(other.id);
  mocks.auth.mockResolvedValue({ userId: "u1", sessionId: "revoked" });
  expect((await sessions("clerk", revoke)).status).toBe(401);
});

it("requires live Keyring access and the original linked account before contacting the grant API", async () => {
  vi.stubEnv("KEYRING_ENABLED", "true");
  vi.stubEnv("KEYRING_APP_ORIGIN", origin);
  vi.stubEnv("KEYRING_CLIENT_ID", "clt_1234567890123456");
  vi.stubEnv("KEYRING_CLIENT_SECRET", "test".repeat(10));
  mocks.auth.mockResolvedValue({});
  const call = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", call);
  const decision = {
    current: "a".repeat(43),
    target: "others",
    subject: "ignored",
    access: "ignored",
  };
  expect((await sessions("keyring", decision)).status).toBe(401);
  mocks.activeKeyring.mockResolvedValue({
    userId: "u1",
    subject: "s1",
    access: "synthetic",
  });
  mocks.query.mockResolvedValue({ account: "u2", linked: true });
  expect((await sessions("keyring", decision)).status).toBe(403);
  expect(call).not.toHaveBeenCalled();
  mocks.query.mockResolvedValue({ account: "u1", linked: true });
  expect((await sessions("keyring", decision)).ok).toBe(true);
  expect(call).toHaveBeenCalledWith(
    "https://auth.mitchelmore.uk/api/web-grants",
    expect.objectContaining({
      redirect: "error",
      cache: "no-store",
      body: JSON.stringify({
        access: "synthetic",
        subject: "s1",
        current: decision.current,
        target: "others",
      }),
    }),
  );
  expect(mocks.revokeSession).not.toHaveBeenCalled();
});
