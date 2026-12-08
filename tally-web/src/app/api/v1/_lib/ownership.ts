import { authenticatedClient } from "./convex-server";
import { api } from "../../../../../convex/_generated/api";

/** Accept the stored database owner ID only when it belongs to this signed-in account. */
export async function ownsRecord(subject: string, storedOwner: string): Promise<boolean> {
  if (subject === storedOwner) return true;
  const client = await authenticatedClient();
  const ownerIds = await client.query(api.users.accountOwnerIds, { subject });
  return ownerIds.includes(storedOwner);
}
