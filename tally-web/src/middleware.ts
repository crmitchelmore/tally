import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { settings, browserSession, sessionName } from "@/lib/keyring/session";
import type { NextRequest } from "next/server";

// Polyfill navigator for Clerk SDK edge compatibility
function ensureNavigator(req: NextRequest) {
  if (typeof globalThis.navigator === "undefined") {
    (globalThis as unknown as { navigator: { userAgent: string } }).navigator =
      {
        userAgent: req.headers.get("user-agent") ?? "node",
      };
  }
}

// Public routes that don't require authentication
const isPublicRoute = createRouteMatcher([
  "/",
  "/offline(.*)",
  "/ios",
  "/android",
  "/privacy",
  "/support",
  "/delete-account",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/auth/keyring/(.*)",
  "/__clerk(.*)",
  "/api/v1/public(.*)",
  "/api/v1/auth/user",
]);

// Conditionally apply Clerk middleware only when keys are available
const hasClerkKeys =
  typeof process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY === "string" &&
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY.length > 0;

export default async function middleware(req: NextRequest) {
  ensureNavigator(req);

  if (!hasClerkKeys) {
    // Skip auth checks during builds or when keys are missing
    return NextResponse.next();
  }

  const clerk = clerkMiddleware(async (auth, request) => {
    const { pathname } = request.nextUrl;

    // Only these exact method/path pairs accept scoped opaque API keys.
    // Route handlers and Convex validate them; all other endpoints require a user session.
    const keyRequest =
      request.headers.get("authorization")?.startsWith("Bearer tally_") &&
      ((request.method === "GET" && pathname === "/api/v1/challenges") ||
        (request.method === "POST" && pathname === "/api/v1/entries"));
    if (!isPublicRoute(request) && !keyRequest) {
      const { userId } = await auth();
      if (
        !userId &&
        settings()?.origin === request.nextUrl.origin &&
        !request.headers.has("authorization") &&
        (await browserSession(request.cookies.get(sessionName)?.value))
      ) {
        if (
          !["GET", "HEAD"].includes(request.method) &&
          request.headers.get("origin") !== request.nextUrl.origin
        )
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        return NextResponse.next();
      }
      if (!userId) {
        // API routes return 401 JSON
        if (pathname.startsWith("/api/")) {
          return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        // Pages redirect to sign-in
        const signInUrl = new URL("/sign-in", request.url);
        if (pathname === "/app/settings" && request.nextUrl.searchParams.get("keyring") === "connect") {
          signInUrl.searchParams.set("force_redirect_url", "/app/settings?keyring=connect");
        } else {
          signInUrl.searchParams.set("redirect_url", pathname);
        }
        return NextResponse.redirect(signInUrl);
      }
    }

    return NextResponse.next();
  });

  return clerk(req, {} as never);
}

export const config = {
  matcher: [
    // Skip static files and Next.js internals
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
