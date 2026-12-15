import { auth, clerkClient } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../../../../convex/_generated/api";
import { requireAuth, isAuthError } from "../_lib/auth";
import { rejectCrossOrigin } from "../_lib/origin";

export async function DELETE(request: Request) {
  const identity = await requireAuth();
  if (isAuthError(identity)) return identity.response;
  if(identity.keyring)return NextResponse.json({error:"Use the original Tally sign-in to delete this account."},{status:403});
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;
  try {
    const session = await auth();
    // Match requireAuth's cookie-first precedence so mixed credentials cannot
    // delete one account's data and another account's sign-in identity.
    const token = session.userId
      ? await session.getToken()
      : request.headers.get("authorization")?.replace(/^Bearer /, "");
    if (!token || !process.env.NEXT_PUBLIC_CONVEX_URL) throw new Error("Account service unavailable");
    const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL);
    convex.setAuth(token);
    // Delete data before revoking the account so a failed request can be retried.
    await convex.mutation(api.users.deleteOwnAccountData, {});
    await (await clerkClient()).users.deleteUser(identity.userId);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "We could not finish deleting your account. Please try again or contact support." }, { status: 500 });
  }
}
