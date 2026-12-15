import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("deploys an unregistered issuer with Clerk alone even when optional environment reads throw", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "clerk.fixture.example");
  const env = process.env;
  const trap = new Proxy(env, {
    get(target, key, receiver) {
      if (key === "KEYRING_CLIENT_ID")
        throw new Error("Unset Convex auth variable");
      return Reflect.get(target, key, receiver);
    },
  });
  process.env = trap;
  try {
    const config = (await import("../../../convex/auth.config")).default;
    expect(config.providers).toEqual([
      {
        type: "customJwt",
        issuer: "https://clerk.fixture.example",
        algorithm: "RS256",
        jwks: "https://clerk.fixture.example/.well-known/jwks.json",
      },
    ]);
    const { keyringEnabled } = await import("../../../convex/access");
    expect(keyringEnabled()).toBe(false);
  } finally {
    process.env = env;
  }
});

it("pins only Tally's client ID to the production Clerk origin", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "clerk.tally-tracker.app");
  const { keyringAudience } = await import("../../../convex/keyringAudience");
  const config = (await import("../../../convex/auth.config")).default;
  expect(config.providers[1]).toEqual({
    type: "customJwt",
    issuer: "https://auth.mitchelmore.uk",
    algorithm: "RS256",
    applicationID: "clt_KbW2axFQW5jWSQok",
    jwks: "https://auth.mitchelmore.uk/api/auth/jwks",
  });
  expect(
    keyringAudience("https://clerk.tally-tracker.app.example"),
  ).toBeUndefined();
});

it("advertises only the active production Tally registration without sending credentials", async () => {
  vi.stubEnv("KEYRING_ENABLED", "true");
  vi.stubEnv("KEYRING_CLIENT_ID", "clt_KbW2axFQW5jWSQok");
  vi.stubEnv("KEYRING_CLIENT_SECRET", "s".repeat(48));
  vi.stubEnv("KEYRING_APP_ORIGIN", "https://tally-tracker.app");
  const fetcher = vi.spyOn(globalThis, "fetch");
  try {
    for (const [id, expected] of [
      ["wrong", false],
      ["clt_KbW2axFQW5jWSQok", true],
    ]) {
      vi.resetModules();
      const { registrationReady } = await import("./readiness");
      fetcher.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            Location: "https://auth.mitchelmore.uk/account?app=" + id,
          },
        }),
      );
      expect(await registrationReady()).toBe(expected);
      expect(await registrationReady()).toBe(expected);
    }
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][0]).toBe("https://tally.mitchelmore.uk/");
    expect(fetcher.mock.calls[0][1]?.headers).toBeUndefined();
  } finally {
    fetcher.mockRestore();
  }
});
