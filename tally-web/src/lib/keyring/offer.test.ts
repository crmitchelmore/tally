import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { offerMigration } from "./offer";
const request = new Request("https://tally.example/api/v1/auth/user");
const read = async () => ({ account: "old", linked: false });
beforeEach(() => {
  vi.stubEnv("KEYRING_ENABLED", "true");
  vi.stubEnv("KEYRING_CLIENT_ID", "clt_1234567890123456");
  vi.stubEnv("KEYRING_CLIENT_SECRET", "s".repeat(48));
  vi.stubEnv("KEYRING_APP_ORIGIN", "https://tally.example");
  vi.stubEnv("KEYRING_MIGRATION_USERS", "other, old");
});
afterEach(() => vi.unstubAllEnvs());
it("only offers a verified matching profile in the active rollout", async () => {
  expect(await offerMigration(request, "old", true, read)).toBe(true);
  expect(await offerMigration(request, "old", false, read)).toBe(false);
  expect(
    await offerMigration(request, "old", true, async () => ({
      account: "old",
      linked: true,
    })),
  ).toBe(false);
  expect(
    await offerMigration(request, "old", true, async () => ({
      account: "other",
      linked: false,
    })),
  ).toBe(false);
  expect(
    await offerMigration(request, "old", true, async () => {
      throw Error();
    }),
  ).toBe(false);
  expect(
    await offerMigration(
      new Request("https://preview.example"),
      "old",
      true,
      read,
    ),
  ).toBe(false);
});
it("leaves sign-in alone when disabled or outside the pilot", async () => {
  const fn = vi.fn(read);
  expect(await offerMigration(request, "ol", true, fn)).toBe(false);
  vi.stubEnv("KEYRING_MIGRATION_USERS", "");
  expect(await offerMigration(request, "old", true, fn)).toBe(false);
  vi.stubEnv("KEYRING_MIGRATION_USERS", "all");
  vi.stubEnv("KEYRING_ENABLED", "false");
  expect(await offerMigration(request, "old", true, fn)).toBe(false);
  expect(fn).not.toHaveBeenCalled();
});

it("restricts the pilot invitation to the server-verified owner even with a broader audience", async () => {
  vi.stubEnv("KEYRING_MIGRATION_USERS", "all");
  vi.stubEnv("KEYRING_MIGRATION_OWNER_EMAIL", "owner@example.com");
  expect(await offerMigration(request, "old", true, read)).toBe(false);
  expect(
    await offerMigration(request, "old", true, read, "other@example.com"),
  ).toBe(false);
  expect(
    await offerMigration(request, "old", false, read, "owner@example.com"),
  ).toBe(false);
  expect(
    await offerMigration(request, "old", true, read, "Owner@example.com"),
  ).toBe(true);
});
