import * as oidc from "openid-client";
import { issuer, settings } from "./session";

type Config = NonNullable<ReturnType<typeof settings>>;
async function provider(config: Config) {
  const client = await oidc.discovery(
    new URL(issuer),
    config.clientId,
    {
      id_token_signed_response_alg: "RS256",
      token_endpoint_auth_method: "client_secret_basic",
    },
    oidc.ClientSecretBasic(config.secret),
  );
  const metadata = client.serverMetadata();
  for (const url of [
    metadata.token_endpoint,
    metadata.jwks_uri,
    metadata.authorization_endpoint,
    metadata.userinfo_endpoint,
  ]) {
    if (!url || new URL(url).origin !== issuer)
      throw new Error("Unexpected Keyring endpoint");
  }
  oidc.enableNonRepudiationChecks(client);
  return client;
}
export async function begin(config: Config) {
  return authorization(config, await provider(config));
}

// The first-party SDK accepts exactly this issuer and authorization path.
// Start locally. Exchange still verifies live metadata and signing keys.
export function beginNative(config: Config) {
  const client = new oidc.Configuration(
    {
      issuer,
      authorization_endpoint: issuer + "/api/auth/oauth2/authorize",
    },
    config.clientId,
  );
  return authorization(config, client);
}

async function authorization(config: Config, client: oidc.Configuration) {
  const state = oidc.randomState(),
    nonce = oidc.randomNonce(),
    verifier = oidc.randomPKCECodeVerifier();
  const url = oidc.buildAuthorizationUrl(client, {
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "openid email",
    state,
    nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    prompt: "login",
    max_age: "0",
  });
  return { state, nonce, verifier, url };
}
export async function exchange(
  config: Config,
  search: string,
  transaction: { state: string; nonce: string; verifier: string },
) {
  const client = await provider(config);
  const callback = new URL(config.redirectUri);
  callback.search = search;
  const tokens = await oidc.authorizationCodeGrant(client, callback, {
    expectedState: transaction.state,
    expectedNonce: transaction.nonce,
    pkceCodeVerifier: transaction.verifier,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  if (
    !tokens.id_token ||
    !claims?.sub ||
    claims.iss !== issuer ||
    claims.aud !== config.clientId ||
    !claims.auth_time ||
    Math.abs(Date.now() / 1000 - claims.auth_time) > 330
  )
    throw new Error("Fresh sign-in required");
  const info = await oidc.fetchUserInfo(
    client,
    tokens.access_token,
    claims.sub,
  );
  if (!info.email || info.email_verified !== true)
    throw new Error("Verified email required");
  return {
    subject: claims.sub,
    token: tokens.id_token,
    access: tokens.access_token,
    email: info.email.toLowerCase(),
    ttl: Math.floor(
      Math.min(600, tokens.expires_in ?? 600, claims.exp - Date.now() / 1000),
    ),
  };
}
export async function revoke(config: Config, access: string) {
  const client = await provider(config);
  if (
    client.serverMetadata().revocation_endpoint !==
    issuer + "/api/auth/oauth2/revoke"
  )
    throw new Error("Invalid revocation URL");
  await oidc.tokenRevocation(client, access);
}
