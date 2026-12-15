/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import schema from "../../../convex/schema";
import {
  browserSession,
  flowName,
  issuer,
  seal,
  sessionName,
  settings,
  unseal,
} from "./session";
import { generateKey } from "@/app/api/v1/_lib/api-key";
// Use a synthetic audience to exercise both enabled and disabled configurations.
vi.mock("../../../convex/keyringAudience", () => ({
  keyringAudience: (origin: string) =>
    origin === "https://clerk.tally-tracker.app"
      ? process.env.KEYRING_CLIENT_ID || undefined
      : undefined,
}));
const modules = import.meta.glob("../../../convex/**/*.{js,ts}");
const legacyIssuer = "https://clerk.tally-tracker.app";
const nonce = "a".repeat(43);
const clientId = "clt_1234567890123456";
const goal = {
  name: "Read",
  target: 100,
  timeframeType: "year" as const,
  startDate: "2026-01-01",
  endDate: "2026-12-31",
  color: "#FF4747",
  icon: "book",
  isPublic: false,
};
beforeEach(() => {
  vi.stubEnv("KEYRING_ENABLED", "true");
  vi.stubEnv("KEYRING_CLIENT_ID", clientId);
  vi.stubEnv("KEYRING_CLIENT_SECRET", "fixture".repeat(8));
  vi.stubEnv("KEYRING_APP_ORIGIN", "https://tally.example");
});
afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  const t = convexTest(schema, modules);
  const original = t.withIdentity({
    issuer: legacyIssuer,
    subject: "original",
  });
  const newLogin = t.withIdentity({ issuer, subject: "newid", nonce });
  const user = await original.mutation(api.users.create, {
    clerkId: "original",
    name: "Sample",
    email: "sample@example.com",
  });
  return { t, original, newLogin, user };
}
describe("Keyring migration", () => {
  it("confirms only the original account even after a pending intent changes", async () => {
    const { t, original, newLogin } = await fixture();
    const second = t.withIdentity({ issuer: legacyIssuer, subject: "second" });
    await second.mutation(api.users.create, {
      clerkId: "second",
      email: "second@example.com",
      name: "Second",
    });
    await original.mutation(api.users.prepareKeyringLink, { nonce });
    await original.mutation(api.users.prepareKeyringLink, {
      nonce: "c".repeat(43),
    });
    await second.mutation(api.users.prepareKeyringLink, { nonce });
    await expect(
      newLogin.mutation(api.users.finishKeyringLink, { account: "original" }),
    ).rejects.toThrow();
    for (const account of [original, second])
      expect((await account.query(api.users.currentAccount, {})).linked).toBe(
        false,
      );
  });
  it("keeps legacy accounts, data, API keys and mobile access, without email matching", async () => {
    const { original, newLogin, user, t } = await fixture();
    const challenge = await original.mutation(api.challenges.create, {
      userId: "original",
      ...goal,
    });
    const legacyGoal = await original.mutation(api.challenges.create, {
      userId: user.id,
      ...goal,
    });
    const entry = await original.mutation(api.entries.create, {
      challengeId: challenge.id,
      userId: "original",
      date: "2026-02-03",
      count: 6,
    });
    const { digest, prefix } = generateKey();
    await original.mutation(api.apiKeys.create, {
      name: "Fixture",
      digest,
      prefix,
      scopes: ["challenges:read"],
    });
    const before = await original.query(api.apiKeys.list, {});
    const sameEmail = t.withIdentity({
      issuer,
      subject: "original",
      email: "sample@example.com",
    });
    await expect(
      sameEmail.query(api.users.currentAccount, {}),
    ).rejects.toThrow();
    await expect(
      newLogin.query(api.challenges.get, { id: challenge.id }),
    ).rejects.toThrow();
    await original.mutation(api.users.prepareKeyringLink, { nonce });
    await expect(
      newLogin.mutation(api.users.finishKeyringLink, { account: "original" }),
    ).resolves.toEqual({ account: "original" });
    await expect(
      newLogin.mutation(api.users.finishKeyringLink, { account: "original" }),
    ).rejects.toThrow();
    for (const login of [newLogin, original]) {
      expect((await login.query(api.users.currentAccount, {})).account).toBe(
        "original",
      );
      expect(await login.query(api.entries.get, { id: entry.id })).toEqual(
        entry,
      );
      expect(
        await login.query(api.challenges.get, { id: legacyGoal.id }),
      ).toEqual(legacyGoal);
      expect(await login.query(api.apiKeys.list, {})).toEqual(before);
    }
    expect(
      await t.run(async (c) => (await c.db.query("users").collect()).length),
    ).toBe(1);
    await expect(
      newLogin.mutation(api.users.deleteOwnAccountData, {}),
    ).rejects.toThrow("Original sign-in");
    expect(await t.query(internal.users.keyringProgress, {})).toMatchObject({
      active: 1,
      linked: 1,
      pending: 0,
      duplicateOwners: 0,
      duplicateLinks: 0,
    });
    await original.mutation(api.users.deleteOwnAccountData, {});
    await expect(
      newLogin.query(api.users.currentAccount, {}),
    ).rejects.toThrow();
  });
  it("rejects a changed issuer, wrong nonce, a reused identity and stale proof", async () => {
    const { original, newLogin, t } = await fixture();
    await original.mutation(api.users.prepareKeyringLink, { nonce });
    for (const invalid of [
      { issuer: "https://other.example", subject: "original", nonce },
      { issuer, subject: "other", nonce: "b".repeat(43) },
    ]) {
      await expect(
        t
          .withIdentity(invalid)
          .mutation(api.users.finishKeyringLink, { account: "original" }),
      ).rejects.toThrow();
    }
    await newLogin.mutation(api.users.finishKeyringLink, {
      account: "original",
    });
    const bob = t.withIdentity({ issuer: legacyIssuer, subject: "bob" });
    await bob.mutation(api.users.create, {
      clerkId: "bob",
      email: "bob@example.org",
      name: "Bob",
    });
    const other = "b".repeat(43);
    await bob.mutation(api.users.prepareKeyringLink, { nonce: other });
    await expect(
      t
        .withIdentity({ issuer, subject: "newid", nonce: other })
        .mutation(api.users.finishKeyringLink, { account: "bob" }),
    ).rejects.toThrow();
    await t.run(async (c) => {
      const b = await c.db
        .query("users")
        .withIndex("by_clerk_id", (q) => q.eq("clerkId", "bob"))
        .unique();
      await c.db.patch(b!._id, { pendingLinkUntil: 0 });
    });
    await expect(
      t
        .withIdentity({ issuer, subject: "newbob", nonce: other })
        .mutation(api.users.finishKeyringLink, { account: "bob" }),
    ).rejects.toThrow();
    vi.stubEnv("KEYRING_CLIENT_ID", "");
    await expect(
      newLogin.query(api.users.currentAccount, {}),
    ).rejects.toThrow();
    expect((await original.query(api.users.currentAccount, {})).account).toBe(
      "original",
    );
  });
  it("seals cookies by origin, audience and purpose and disables them on rollback", async () => {
    const cfg = settings()!;
    const value = await seal(
      cfg,
      sessionName,
      {
        account: "original",
        subject: "newid",
        token: "token",
        access: "access",
      },
      60,
    );
    expect((await browserSession(value))?.userId).toBe("original");
    expect(await unseal(cfg, flowName, value)).toBeNull();
    expect(
      await unseal(
        { ...cfg, origin: "https://other.example" },
        sessionName,
        value,
      ),
    ).toBeNull();
    expect(await browserSession(value + "extra")).toBeNull();
    vi.stubEnv("KEYRING_ENABLED", "false");
    expect(await browserSession(value)).toBeNull();
  });
});
