import { settings } from "./session";

// The owner pilot and the prompts have separate switches. Never select by
// a client-supplied email, and never make provisioning depend on the prompt.
export async function offerMigration(
  request: Request,
  account: string,
  verified: boolean,
  readProfile: () => Promise<{ account: string; linked: boolean }>,
) {
  const audience = process.env.KEYRING_MIGRATION_USERS?.trim();
  if (
    !verified ||
    !audience ||
    settings()?.origin !== new URL(request.url).origin
  )
    return false;
  if (
    audience !== "all" &&
    !audience.split(",").some((id) => id.trim() === account)
  )
    return false;
  try {
    const profile = await readProfile();
    return profile.account === account && profile.linked === false;
  } catch {
    return false;
  }
}
