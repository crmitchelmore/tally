import { issuer, settings } from "./session";
import { keyringAudience } from "../../../convex/keyringAudience";

const app = "https://tally-tracker.app";
const domain = "https://tally.mitchelmore.uk/";
let cached:
  { client: string; until: number; result: Promise<boolean> } | undefined;

// Only advertise production sign-in after the owner has approved this exact
// callback client. The domain points to the app account only while active.
// No cookies, account details or secrets are sent. The issuer independently
// verifies each authorization even when this short UI cache is warm.
export async function registrationReady() {
  const config = settings();
  if (!config) return false;
  if (config.origin !== app) return true;
  const client = config.clientId;
  if (client !== keyringAudience("https://clerk.tally-tracker.app"))
    return false;
  if (cached?.client === client && cached.until > Date.now())
    return cached.result;
  const result = fetch(domain, {
    method: "HEAD",
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(2000),
  })
    .then(
      (r) =>
        r.status === 302 &&
        r.headers.get("location") === issuer + "/account?app=" + client,
    )
    .catch(() => false);
  cached = { client, until: Date.now() + 5000, result };
  if ((await result) && cached?.result === result)
    cached.until = Date.now() + 30000;
  return result;
}
