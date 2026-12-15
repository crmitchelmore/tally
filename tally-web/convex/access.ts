import { keyringAudience } from "./keyringAudience";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";

export const keyringIssuer = "https://auth.mitchelmore.uk";

function clerkOrigin() {
  const domain =
    process.env.CLERK_JWT_ISSUER_DOMAIN || "https://clerk.tally-tracker.app";
  return (domain.includes("://") ? domain : "https://" + domain).replace(
    /\/$/,
    "",
  );
}

export function keyringEnabled() {
  return !!keyringAudience(clerkOrigin());
}

// Convex verifies the two configured issuers, their signatures and Keyring's Tally audience.
// A new provider subject is never accepted as a legacy Tally user ID.
export async function requireAccount(ctx: QueryCtx): Promise<string> {
  const actor = await ctx.auth.getUserIdentity();
  if (!actor) throw new Error("Authentication required");
  const original = clerkOrigin();
  if (actor.issuer === original && actor.issuer !== keyringIssuer)
    return actor.subject;
  if (actor.issuer !== keyringIssuer)
    throw new Error("Unrecognised sign-in provider");
  if (!keyringAudience(original)) throw new Error("Keyring disabled");
  const user = await ctx.db
    .query("users")
    .withIndex("by_keyring_subject", (q) =>
      q.eq("keyringSubject", actor.subject),
    )
    .unique();
  if (!user || user.deletedAt !== undefined)
    throw new Error("Account link required");
  return user.clerkId;
}

/** Resolve legacy database IDs against the verified Tally account, never the caller. */
export async function requireOwner(
  ctx: QueryCtx,
  ownerId: string,
): Promise<string> {
  const account = await requireAccount(ctx);
  if (ownerId === account) return account;
  const users = await ctx.db
    .query("users")
    .withIndex("by_clerk_id", (q) => q.eq("clerkId", account))
    .collect();
  if (!users.some((user) => String(user._id) === ownerId))
    throw new Error("Not authorized");
  return account;
}

export async function requireChallengeOwner(
  ctx: QueryCtx,
  challengeId: string,
): Promise<Doc<"challenges">> {
  const id = ctx.db.normalizeId("challenges", challengeId);
  const challenge = id ? await ctx.db.get(id) : null;
  if (!challenge) throw new Error("Challenge not found");
  await requireOwner(ctx, challenge.userId);
  return challenge;
}

export async function requireEntryOwner(
  ctx: QueryCtx,
  entryId: string,
): Promise<Doc<"entries">> {
  const id = ctx.db.normalizeId("entries", entryId);
  const entry = id ? await ctx.db.get(id) : null;
  if (!entry) throw new Error("Entry not found");
  await requireOwner(ctx, entry.userId);
  await requireChallengeOwner(ctx, entry.challengeId);
  return entry;
}

export async function requireUserOwner(
  ctx: QueryCtx,
  userId: string,
): Promise<Doc<"users">> {
  const id = ctx.db.normalizeId("users", userId);
  const user = id ? await ctx.db.get(id) : null;
  if (!user) throw new Error("User not found");
  await requireOwner(ctx, user.clerkId);
  return user;
}
