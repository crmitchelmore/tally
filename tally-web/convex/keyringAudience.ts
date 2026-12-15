// Convex requires every environment variable read by auth.config.ts to exist
// during deployment. Keep public audience pins in source alongside the trusted
// issuers. An empty map leaves every deployment Clerk-only.
const clients = new Map<string, string>();

export function keyringAudience(clerkOrigin: string): string | undefined {
  const id = clients.get(clerkOrigin);
  if (id !== undefined && !/^clt_[A-Za-z0-9_-]{16}$/.test(id))
    throw new Error("Invalid Keyring client ID");
  return id;
}
