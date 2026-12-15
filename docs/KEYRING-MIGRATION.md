# Tally account continuity

This is an additive web migration. The feature is disabled unless configured. Existing mobile apps, API keys, Clerk sessions and sign-up continue working. Keyring alone cannot create or claim a Tally record. Keep Clerk enabled until the entire audience and all supported clients have moved.

## Trust model

- Convex validates Clerk as before. The optional second provider accepts the exact Keyring issuer, its RS256 keys and this application's client ID as audience. Never remove the audience check. See [Convex custom JWT providers](https://docs.convex.dev/auth/advanced/custom-jwt).
- A signed-in user opens Settings and chooses **Connect Keyring**. The application registers a five-minute intent with their existing authenticated Tally account. Authorisation uses S256 PKCE, state, a nonce, fresh authentication and validated discovery. The callback verifies the signed token, issuer, audience, expiry, nonce, auth time and UserInfo subject. It requires the same verified Clerk primary email, the same original Clerk session and an explicit confirmation. The pending browser proof expires after three minutes.
- On confirmation, the same Convex user document is patched with the authenticated Keyring subject and link timestamp. The original owner ID, Convex document ID and all data keys remain stable. The transaction rejects expired intents and conflicts in either direction. A new login uses the provider issuer and subject. An email match never serves as an account key.
- Tally stores browser credentials in short-lived, purpose-separated encrypted Secure/HttpOnly cookies. A Keyring web session has an upper bound of ten minutes and uses no refresh token. UserInfo rechecks the live grant on protected data requests. The web app checks the original account status when starting a linked session. Mobile requests keep their existing bearer and capability rules. Sign in with the original method for permanent account deletion.
- The connection is excluded from user-controlled import and export data. The internal Convex query `users:keyringProgress` returns aggregate counts only. No user list, email addresses or credentials belong in Git, build output or CI logs.

## Pilot setup

1. Create a dedicated Tally **server** client in Keyring. Use an exact HTTPS callback at `https://tally-tracker.app/auth/keyring/callback`, RS256, `openid email`, PKCE and no device, offline or email-less signup. Start owner-only. Keep development and production clients separate.
2. Deploy the additive Convex schema with Clerk still enabled. Record a backup and the deployed revision before any production change. After registration, pin the public Keyring client ID against the matching Clerk HTTPS issuer in the `clients` map in `tally-web/convex/keyringAudience.ts` and redeploy auth config. Use a distinct Clerk issuer per environment. Convex requires every variable referenced by auth config to be present at deployment, even with a fallback. No client secret goes to Convex.
3. Configure the same `KEYRING_CLIENT_ID`, a server-only `KEYRING_CLIENT_SECRET` and `KEYRING_APP_ORIGIN=https://tally-tracker.app` in Vercel. Leave `KEYRING_ENABLED` unset until the issuer, callback and audience match. The live release also requires the existing Clerk and Convex configuration.
4. Use the internal aggregate query to reconcile active, soft-deleted, missing or duplicate accounts with the Clerk inventory. Investigate differences privately. Never use an email CSV to overwrite Tally ownership.
5. Set `KEYRING_ENABLED=true` on the target web deployment and redeploy. As the pilot user, connect from Settings, explicitly confirm and then sign out. Sign back in with Keyring and verify history, challenge privacy, follows, integration keys and existing mobile access. Confirm a second unlinked identity cannot see these records. Repeat on the actual staging and production hosts, including verification of the custom nonce claim in Convex.
6. After the pilot, expand access only to the intended audience. Existing users individually confirm both identities. An account with an inaccessible original login must first complete recovery through the original provider. A hidden Apple address must match the original verified relay. Do not transfer passwords or provider access tokens.

## Rollback

Unset `KEYRING_ENABLED` and redeploy the web app. Remove the matching entry from the audience map and redeploy auth config if immediate shutdown of that provider is required. Pause the Keyring client. Keep the additive fields intact. No history or IDs need rewriting. Existing Clerk sign-in remains the recovery route.

A main-branch merge triggers production workflows. Follow AGENTS.md, verify internal Alpha delivery for a releasable change and obtain separate approval for stable distribution.

## Sign-in invitation

After enabling the owner pilot, set the server-only Vercel variable `KEYRING_MIGRATION_USERS` to a comma-separated list of invited original Clerk user IDs. Use `all` only when the Keyring client also admits the full audience. Unset it to stop invitations without affecting existing links. Invitations are UI guidance only. The existing provider, consent, callback and account checks control access.

The existing authenticated provisioning request may offer migration to a verified, active, unlinked returning user. A new profile, disabled deployment, offline mode, or failed status check gives no invitation. A dismissal suppresses the prompt on that device for seven days per account. Settings remains available. Android and earlier iOS clients open the fixed Tally web settings URL without a credential or identifier. Current iOS clients can also use [native Keyring](keyring-apple.md) with separate confirmation. Check the email in the web prompt and switch browser accounts first if necessary. The original app login remains in place. Never sign a person in or confirm a link based on the mobile handoff URL.

## Session management

Settings shows sessions for the sign-in method in use. Clerk sessions include native ticket sign-ins. Keyring web grants have a separate ten-minute ceiling. Switch sign-in method to manage the other list. This separation keeps either method from revoking the other provider’s sessions. API keys are independent. A timestamp describes account access only.

Roll out Keyring’s server-only `/api/web-grants` endpoint before updating Tally. It requires the pinned confidential client, a live access token and matching subject. There are no new environment variables. Tally validates the account link before every request. List handles are non-authorizing digests. The browser must return the displayed current handle when revoking one or all other listed sessions. Clerk revocation is sequential and can partially succeed. Refresh to reconcile after any failure.

Removing a Keyring web grant blocks the next live UserInfo check. Already issued signed tokens and cached data can remain until expiry or a fresh check. A discarded grant can still appear until expiry if provider cleanup was unavailable. Clerk controls the lifetime of its own clients and signed tokens. No session action removes account links or changes data.
