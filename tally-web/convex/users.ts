import { requireAccount, keyringEnabled, keyringIssuer, requireOwner, requireUserOwner } from "./access";
import { v } from "convex/values";
import { mutation, query, internalQuery } from "./_generated/server";
import { Doc } from "./_generated/dataModel";

// Helper to check if a record is not soft-deleted
function isNotDeleted<T extends { deletedAt?: number }>(doc: T): boolean {
  return doc.deletedAt === undefined;
}

// Helper to convert user doc to API format
function toApiFormat(user: Doc<"users">) {
  return {
    id: user._id,
    clerkId: user.clerkId,
    email: user.email,
    name: user.name,
    dashboardConfig: user.dashboardConfig,
    createdAt: new Date(user.createdAt).toISOString(),
    updatedAt: new Date(user.updatedAt || user.createdAt).toISOString(),
  };
}

/**
 * Get user by Clerk ID (excludes soft-deleted)
 */
export const getByClerkId = query({
  args: { clerkId: v.string() },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.clerkId);
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_id", (q) => q.eq("clerkId", args.clerkId))
      .first();
    
    if (!user || !isNotDeleted(user)) return null;
    
    return toApiFormat(user);
  },
});

/**
 * Create a new user
 */
export const create = mutation({
  args: {
    clerkId: v.string(),
    email: v.string(),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    await requireOwner(ctx, args.clerkId);
    const existing = await ctx.db.query("users").withIndex("by_clerk_id", q => q.eq("clerkId", args.clerkId)).first();
    if (existing && existing.deletedAt === undefined) return toApiFormat(existing);
    if (existing) throw new Error("Account is deleted");
    const now = Date.now();
    const userId = await ctx.db.insert("users", {
      clerkId: args.clerkId,
      email: args.email,
      name: args.name,
      createdAt: now,
      updatedAt: now,
    });
    const user = await ctx.db.get(userId);
    if (!user) throw new Error("Failed to create user");
    
    return toApiFormat(user);
  },
});

/**
 * Update a user
 */
export const update = mutation({
  args: {
    id: v.id("users"),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireUserOwner(ctx, args.id);
    const { id, ...updates } = args;
    await ctx.db.patch(id, {
      ...updates,
      updatedAt: Date.now(),
    });
    const user = await ctx.db.get(id);
    if (!user) throw new Error("User not found");
    
    return toApiFormat(user);
  },
});

/**
 * Soft delete a user
 */
export const remove = mutation({
  args: { 
    id: v.id("users"),
    deletedBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireUserOwner(ctx, args.id);
    const now = Date.now();
    await ctx.db.patch(args.id, { 
      deletedAt: now,
      deletedBy: args.deletedBy,
    });
    return { success: true, deletedAt: now };
  },
});

/**
 * Restore a soft-deleted user
 */
export const restore = mutation({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    await requireUserOwner(ctx, args.id);
    await ctx.db.patch(args.id, { 
      deletedAt: undefined,
      deletedBy: undefined,
    });
    const user = await ctx.db.get(args.id);
    if (!user) throw new Error("User not found after restore");
    return toApiFormat(user);
  },
});

/**
 * Update user preferences (dashboard config, etc.)
 */
export const updatePreferences = mutation({
  args: {
    id: v.id("users"),
  dashboardConfig: v.optional(v.object({
    panels: v.object({
      highlights: v.boolean(),
      personalRecords: v.boolean(),
      progressGraph: v.boolean(),
      burnUpChart: v.boolean(),
      setsStats: v.boolean(),
    }),
    visible: v.optional(v.array(
      v.union(
        v.literal("activeChallenges"),
        v.literal("highlights"),
        v.literal("personalRecords"),
        v.literal("progressGraph"),
        v.literal("burnUpChart")
      )
    )),
    hidden: v.optional(v.array(
      v.union(
        v.literal("activeChallenges"),
        v.literal("highlights"),
        v.literal("personalRecords"),
        v.literal("progressGraph"),
        v.literal("burnUpChart")
      )
    )),
    order: v.optional(v.array(
      v.union(
        v.literal("activeChallenges"),
        v.literal("highlights"),
        v.literal("personalRecords"),
        v.literal("progressGraph"),
        v.literal("burnUpChart")
      )
    )),
  })),
  },
  handler: async (ctx, args) => {
    await requireUserOwner(ctx, args.id);
    const { id, ...updates } = args;
    await ctx.db.patch(id, {
      ...updates,
      updatedAt: Date.now(),
    });
    const user = await ctx.db.get(id);
    if (!user) throw new Error("User not found");
    
    return toApiFormat(user);
  },
});

/** Permanent deletion, including records previously moved to Trash. No user ID is accepted from the caller. */
export const deleteOwnAccountData = mutation({
  args: {},
  handler: async (ctx) => {
    if ((await ctx.auth.getUserIdentity())?.issuer === keyringIssuer)
      throw new Error("Original sign-in required for account deletion");
    const account = await requireAccount(ctx);
    const users = await ctx.db.query("users").withIndex("by_clerk_id", q => q.eq("clerkId", account)).collect();
    const ownerIds = new Set([account, ...users.map(user => String(user._id))]);
    for (const userId of ownerIds) {
      const challenges = await ctx.db.query("challenges").withIndex("by_user_id", q => q.eq("userId", userId)).collect();
      for (const challenge of challenges) {
        const entries = await ctx.db.query("entries").withIndex("by_challenge_id", q => q.eq("challengeId", String(challenge._id))).collect();
        const follows = await ctx.db.query("follows").withIndex("by_challenge_id", q => q.eq("challengeId", String(challenge._id))).collect();
        const reports = await ctx.db.query("moderationReports").withIndex("by_challenge", q => q.eq("challengeId", challenge._id)).collect();
        for (const record of [...entries, ...follows, ...reports]) await ctx.db.delete(record._id);
        await ctx.db.delete(challenge._id);
      }
      const entries = await ctx.db.query("entries").withIndex("by_user_id", q => q.eq("userId", userId)).collect();
      const follows = await ctx.db.query("follows").withIndex("by_user_id", q => q.eq("userId", userId)).collect();
      for (const record of [...entries, ...follows]) await ctx.db.delete(record._id);
    }
    for (const userId of ownerIds) {
      const reports = await ctx.db.query("moderationReports").withIndex("by_reporter_created", q => q.eq("reporterId", userId)).collect();
      const blocks = await ctx.db.query("userBlocks").withIndex("by_user_blocked", q => q.eq("userId", userId)).collect();
      const blockedBy = await ctx.db.query("userBlocks").withIndex("by_blocked", q => q.eq("blockedUserId", userId)).collect();
      for (const record of [...reports, ...blocks, ...blockedBy]) await ctx.db.delete(record._id);
    }
    for (const table of ["apiKeys", "entryReceipts"] as const) {
      const records = table === "apiKeys"
        ? await ctx.db.query("apiKeys").withIndex("by_owner", q => q.eq("userId", account)).collect()
        : await ctx.db.query("entryReceipts").withIndex("by_owner_event", q => q.eq("userId", account)).collect();
      for (const record of records) await ctx.db.delete(record._id);
    }
    for (const user of users) await ctx.db.delete(user._id);
    return { success: true };
  },
});

// Link only an existing, unambiguous, non-deleted account. Never query by email.
// A link has two independently authenticated halves. The Clerk side initiates
// the transaction. Only a Keyring ID token for this client carrying that nonce
// can finish it, and no API accepts the target account ID as an argument.
export const prepareKeyringLink = mutation({
  args: { nonce: v.string() },
  handler: async (ctx, { nonce }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || identity.issuer === keyringIssuer || !keyringEnabled())
      throw new Error("Original sign-in required");
    const account = await requireAccount(ctx);
    if (!/^[a-zA-Z0-9_-]{43}$/.test(nonce)) throw new Error("Invalid link request");
    const user = await ctx.db.query("users").withIndex("by_clerk_id", q => q.eq("clerkId", account)).unique();
    if (!user || user.deletedAt !== undefined || user.keyringSubject)
      throw new Error("Account unavailable or already linked");
    if (await ctx.db.query("users").withIndex("by_link_nonce", q => q.eq("pendingLinkNonce", nonce)).first())
      throw new Error("Link already in progress");
    await ctx.db.patch(user._id, {pendingLinkNonce: nonce, pendingLinkUntil: Date.now() + 300000});
    return { ready: true };
  },
});

export const finishKeyringLink = mutation({
  args: { account: v.string() },
  handler: async (ctx, { account }) => {
    const id = await ctx.auth.getUserIdentity();
    if (!id || id.issuer !== keyringIssuer || !keyringEnabled() ||
      !id.subject || typeof id.nonce !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(id.nonce))
      throw new Error("Keyring proof required");
    const nonce = id.nonce;
    // Lock both the original account and the signed nonce before any write.
    const user = await ctx.db.query("users").withIndex("by_clerk_id", q => q.eq("clerkId", account)).unique();
    if (!user || user.pendingLinkNonce !== nonce || user.deletedAt !== undefined ||
        user.keyringSubject || (user.pendingLinkUntil ?? 0) <= Date.now())
      throw new Error("Link unavailable");
    const existing = await ctx.db.query("users").withIndex("by_keyring_subject", q => q.eq("keyringSubject", id.subject)).first();
    if (existing) throw new Error("Identity already linked");
    await ctx.db.patch(user._id, {keyringSubject: id.subject, keyringLinkedAt: Date.now(), pendingLinkNonce: undefined, pendingLinkUntil: undefined});
    return { account: user.clerkId };
  },
});

export const currentAccount = query({
  args: {},
  handler: async ctx => {
    const account = await requireAccount(ctx);
    const user = await ctx.db.query("users").withIndex("by_clerk_id", q => q.eq("clerkId", account)).unique();
    if (!user || user.deletedAt !== undefined) throw new Error("Account unavailable");
    return { account, linked: !!user.keyringSubject, name: user.name, email: user.email };
  },
});


// Run from the trusted Convex operator console. Never export identity strings
// or contact details into release logs.
export const keyringProgress = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("users").take(1001);
    if (rows.length > 1000) throw new Error("Use paginated reconciliation for this deployment");
    const active = rows.filter(row => row.deletedAt === undefined);
    const linked = active.filter(row => row.keyringSubject);
    return {
      active: active.length,
      linked: linked.length,
      pending: active.length - linked.length,
      deleted: rows.length - active.length,
      duplicateOwners: rows.length - new Set(rows.map(row => row.clerkId)).size,
      duplicateLinks: linked.length - new Set(linked.map(row => row.keyringSubject)).size,
    };
  },
});
