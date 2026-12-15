/**
 * Auth helpers for API routes
 * Supports both cookie-based (web) and Bearer token (mobile) authentication
 */
import { activeKeyring } from "@/lib/keyring/server";
import { auth, verifyToken } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { headers } from "next/headers";

export interface AuthResult {
  userId: string;
  keyring?: boolean;
}

export interface AuthError {
  response: NextResponse;
}

/**
 * Require authentication for API routes.
 * Supports both cookie-based auth (web) and Bearer token auth (mobile).
 * Returns the stable Tally account key or an error response.
 */
export async function requireAuth(): Promise<AuthResult | AuthError> {
  // First try the standard auth() which handles cookies
  const { userId } = await auth();

  if (userId) {
    return { userId };
  }

  // If no userId from cookies, try Bearer token from Authorization header
  const headersList = await headers();
  const authHeader = headersList.get("authorization");

  if (!authHeader) {
    const session = await activeKeyring();
    if (session) return { userId: session.userId, keyring: true };
  }
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.substring(7); // Remove "Bearer " prefix

    try {
      // Verify the session token using Clerk's verifyToken
      const verifiedToken = await verifyToken(token, {
        secretKey: process.env.CLERK_SECRET_KEY,
      });

      if (verifiedToken?.sub) {
        return { userId: verifiedToken.sub };
      }
    } catch {
      // Do not log bearer credentials or provider error objects.
    }
  }

  return {
    response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
  };
}

/**
 * Type guard to check if auth result is an error
 */
export function isAuthError(
  result: AuthResult | AuthError,
): result is AuthError {
  return "response" in result;
}
