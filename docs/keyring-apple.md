# Native Keyring on iOS

Tally keeps guest data on the device. Opening the existing sign-in sheet checks capability in parallel with Clerk. No request is made for a guest launch. The native email-code and passkey flow uses the same KeyringKit sources as BeadDo, copied from keyring/apple/KeyringKit into ios/Packages/KeyringKit. The Tuist target adds no new provider dependency. Regenerate the workspace after updating the package.

## Activation

1. Register a confidential Tally app in Keyring with the exact callback https://tally-tracker.app/auth/keyring/callback, RS256, verified email and openid email. Approve the intended account audience. Pin the public client ID, callback and signed application ID in Keyring’s nativeApps and use tally.mitchelmore.uk as the passkey domain. Never ship the client secret in an app.
2. Complete the existing Tally web and Convex setup for the same app. Keep the original sign-in working. Set KEYRING_MIGRATION_OWNER_EMAIL to the verified owner email for the pilot. That invitation filter takes priority over KEYRING_MIGRATION_USERS. The original Clerk session and Convex account binding remain required.
3. Set KEYRING_NATIVE_ENABLED=true for native linking. Provisioning returns keyringNative only alongside an eligible migration invitation. The original account and session must match at start, review and explicit confirmation. No user or history is copied.
4. KEYRING_NATIVE_LOGIN=true offers sign-in for existing links once the dedicated hostname resolves to this exact app. Use the original login to establish a link first. The server verifies issuer, nonce, PKCE, signed ID token, subject mapping, verified email and original account standing. A single-use 30-second Clerk ticket starts the normal app session. Accounts using a second factor continue through Clerk. A Keyring revocation alone does not end an already issued Clerk session. End those sessions in Clerk too.
5. Clear KEYRING_NATIVE_LOGIN to stop new native sign-ins while keeping linking available. Clear KEYRING_NATIVE_ENABLED to stop both. No link is removed. The iOS main app uses webcredentials:tally.mitchelmore.uk. The archive must match 8X4ZN58TYH.app.tally.ios. The widget receives no sign-in entitlement.

## API

The start action makes no discovery request. Each warm instance limits starts to 12 per address and 240 total per minute. This local load bound resets across restarts. Keyring independently enforces shared email and proof limits.

The existing provisioning response adds an optional boolean keyringNative. GET /auth/keyring/native returns enabled and login booleans. All native POSTs use JSON without browser cookies. Linking additionally requires the original Clerk session bearer throughout. The start action returns authorization and an encrypted transaction. The finish action takes that transaction and callback, and returns either email and a separate confirmation transaction for linking or a ticket for an already linked account. The confirm action consumes the pending link with a one-time Convex nonce and returns linked. No code, token, ticket or sealed response belongs in telemetry.
