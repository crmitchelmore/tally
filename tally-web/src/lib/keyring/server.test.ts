import { afterEach, expect, it, vi } from "vitest";
import { activeKeyring } from "./server";

const request = vi.hoisted(() => ({
  store: { get: () => ({ value: "one" }) },
}));
vi.mock("next/headers", () => ({ cookies: async () => request.store }));
vi.mock("./session", () => ({
  settings: () => ({}),
  sessionName: "test",
  issuer: "https://issuer.example",
  browserSession: async (value: string) => ({ subject: "user", access: value }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("shares checks within a request and sees revocation on the next request", async () => {
  const fetchGrant = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ sub: "user" }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ sub: "user" }));
  vi.stubGlobal("fetch", fetchGrant);
  const sessions = await Promise.all([activeKeyring(), activeKeyring()]);
  expect(sessions[0]?.subject).toBe("user");
  expect(await activeKeyring()).toEqual(sessions[1]);
  expect(fetchGrant).toHaveBeenCalledTimes(1);
  request.store = { ...request.store };
  expect(await activeKeyring()).toBeNull();
  request.store.get = () => ({ value: "two" });
  expect((await activeKeyring())?.access).toBe("two");
  expect(fetchGrant).toHaveBeenCalledTimes(3);
});
