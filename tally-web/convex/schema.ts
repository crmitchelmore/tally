import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Convex schema for Tally app
 * Matches the types defined in src/app/api/v1/_lib/types.ts
 * 
 * Note: Using v.number() for timestamps for backward compatibility with existing data,
 * but the API layer will convert to/from ISO strings.
 * Some fields are optional to handle migration from existing data.
 */

export default defineSchema({
  apiKeys: defineTable({userId:v.string(), name:v.string(), digest:v.string(), prefix:v.string(), scopes:v.array(v.union(v.literal("challenges:read"),v.literal("entries:write"))), createdAt:v.number(), revokedAt:v.optional(v.number())}).index("by_owner",["userId"]).index("by_digest",["digest"]),
  entryReceipts: defineTable({userId:v.string(), externalEventId:v.string(), payload:v.string(), entryId:v.id("entries"), response:v.string()}).index("by_owner_event",["userId","externalEventId"]),
  moderationReports: defineTable({
    reporterId: v.string(),
    challengeId: v.id("challenges"),
    reason: v.union(v.literal("abuse"), v.literal("sexual"), v.literal("violence"), v.literal("spam"), v.literal("other")),
    detail: v.optional(v.string()),
    status: v.union(v.literal("pending"), v.literal("removed"), v.literal("dismissed")),
    createdAt: v.number(),
    reviewedBy: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    reviewNote: v.optional(v.string()),
  }).index("by_challenge", ["challengeId"])
    .index("by_reporter_challenge", ["reporterId", "challengeId"])
    .index("by_reporter_created", ["reporterId", "createdAt"])
    .index("by_status_created", ["status", "createdAt"]),
  userBlocks: defineTable({
    userId: v.string(), blockedUserId: v.string(), createdAt: v.number(),
  }).index("by_user_blocked", ["userId", "blockedUserId"])
    .index("by_blocked", ["blockedUserId"]),
  // Users table
  users: defineTable({
    clerkId: v.string(),
    // Additive migration. Clerk IDs remain stable internal owner keys, even after linking.
    keyringSubject: v.optional(v.string()),
    keyringLinkedAt: v.optional(v.number()),
    pendingLinkNonce: v.optional(v.string()),
    pendingLinkUntil: v.optional(v.number()),
    email: v.string(),
    name: v.string(),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()), // Optional for migration
    avatarUrl: v.optional(v.string()), // From existing data
    // Dashboard panel configuration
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
      // Legacy field - keep for backward compatibility with existing data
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
    // Soft delete fields
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.string()),
  })
    .index("by_clerk_id", ["clerkId"])
    .index("by_keyring_subject", ["keyringSubject"])
    .index("by_link_nonce", ["pendingLinkNonce"]),

  // Challenges table
  challenges: defineTable({
    userId: v.string(),
    name: v.string(),
    target: v.number(),
    timeframeType: v.union(v.literal("year"), v.literal("month"), v.literal("custom")),
    startDate: v.string(), // ISO date
    endDate: v.string(), // ISO date
    color: v.string(),
    icon: v.string(),
    isPublic: v.boolean(),
    moderationStatus: v.optional(v.union(v.literal("pending"), v.literal("removed"), v.literal("reviewed"))),
    isArchived: v.boolean(),
    // Count configuration (optional for backward compatibility)
    countType: v.optional(v.union(v.literal("simple"), v.literal("sets"), v.literal("custom"))),
    unitLabel: v.optional(v.string()),
    defaultIncrement: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()), // Optional for migration
    // Soft delete fields
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.string()),
  })
    .index("by_user_id", ["userId"])
    .index("by_user_archived", ["userId", "isArchived"])
    .index("by_public", ["isPublic", "isArchived"]),

  // Entries table
  entries: defineTable({
    userId: v.string(),
    challengeId: v.string(),
    date: v.string(), // ISO date (YYYY-MM-DD)
    count: v.number(),
    sets: v.optional(v.array(v.number())), // Optional sets breakdown
    note: v.optional(v.string()),
    feeling: v.optional(v.union(
      v.literal("great"),
      v.literal("good"),
      v.literal("okay"),
      v.literal("tough")
    )),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()), // Optional for migration
    // Soft delete fields
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.string()),
  })
    .index("by_user_id", ["userId"])
    .index("by_challenge_id", ["challengeId"])
    .index("by_challenge_date", ["challengeId", "date"])
    .index("by_user_date", ["userId", "date"]),

  // Follows table
  follows: defineTable({
    userId: v.string(),
    challengeId: v.string(),
    createdAt: v.number(),
    // Soft delete fields
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.string()),
  })
    .index("by_user_id", ["userId"])
    .index("by_challenge_id", ["challengeId"])
    .index("by_user_challenge", ["userId", "challengeId"]),
});
