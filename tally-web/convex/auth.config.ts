import type { AuthConfig } from "convex/server";
// Set CLERK_JWT_ISSUER_DOMAIN on isolated deployments only. Preserve the
// established production issuer when no override is configured.
const configuredIssuer =
  process.env.CLERK_JWT_ISSUER_DOMAIN || "https://clerk.tally-tracker.app";
// Clerk dashboard/older deployment configuration may use a bare hostname.
const issuer = configuredIssuer.includes("://")
  ? configuredIssuer
  : `https://${configuredIssuer}`;
if (!/^https:\/\/[^/]+\/?$/.test(issuer)) {
  throw new Error("CLERK_JWT_ISSUER_DOMAIN must be an HTTPS origin");
}
const issuerOrigin = issuer.replace(/\/$/, "");
if (issuerOrigin === "https://auth.mitchelmore.uk")
  throw new Error("Clerk and Keyring must have distinct issuers");
const keyring = process.env.KEYRING_CLIENT_ID?.trim();
if (keyring && !/^clt_[A-Za-z0-9_-]{16}$/.test(keyring))
  throw new Error("Invalid KEYRING_CLIENT_ID");
export default {
  providers: [
    {
      type: "customJwt",
      issuer: issuerOrigin,
      jwks: `${issuerOrigin}/.well-known/jwks.json`,
      algorithm: "RS256",
      // Clerk session JWTs have no aud. This issuer belongs exclusively to Tally.
    },
    ...(keyring
      ? [
          {
            type: "customJwt" as const,
            issuer: "https://auth.mitchelmore.uk",
            algorithm: "RS256" as const,
            applicationID: keyring,
            jwks: "https://auth.mitchelmore.uk/api/auth/jwks",
          },
        ]
      : []),
  ],
} satisfies AuthConfig;
