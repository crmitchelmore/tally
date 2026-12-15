import { registrationReady } from "./readiness";
import { settings } from "./session";

// The owner pilot and the prompts have separate switches. Never select by
// a client-supplied email, and never make provisioning depend on the prompt.
export async function offerMigration(
  request: Request,
  account: string,
  verified: boolean,
  readProfile: () => Promise<{ account: string; linked: boolean }>,
  verifiedPrimary?: string,
) {
  const audience = process.env.KEYRING_MIGRATION_USERS?.trim();
  const owner = process.env.KEYRING_MIGRATION_OWNER_EMAIL?.trim().toLowerCase();
  if (
    !verified ||
    (!owner && !audience) ||
    settings()?.origin !== new URL(request.url).origin
  )
    return false;
  if (
    owner
      ? verifiedPrimary?.toLowerCase() !== owner
      : audience !== "all" &&
        !audience?.split(",").some((id) => id.trim() === account)
  )
    return false;
  try {
    if (!(await registrationReady())) return false;
    const profile = await readProfile();
    return profile.account === account && profile.linked === false;
  } catch {
    return false;
  }
}
