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
