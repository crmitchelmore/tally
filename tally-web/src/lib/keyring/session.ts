import { EncryptJWT, jwtDecrypt } from "jose";

export const issuer = "https://auth.mitchelmore.uk";
export const sessionName = "__Host-tally-keyring";
export const flowName = "__Host-tally-keyring-flow";
export const pendingName = "__Host-tally-keyring-link";
export const cookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
};

export function settings() {
  if (process.env.KEYRING_ENABLED !== "true") return null;
  const clientId = process.env.KEYRING_CLIENT_ID;
  const secret = process.env.KEYRING_CLIENT_SECRET;
  const origin = process.env.KEYRING_APP_ORIGIN;
  if (
    !clientId ||
    !/^clt_[A-Za-z0-9_-]{16}$/.test(clientId) ||
    !secret ||
    secret.length < 32 ||
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).protocol !== "https:" ||
    new URL(origin).origin !== origin
  )
    return null;
  return {
    clientId,
    secret,
    origin,
    redirectUri: origin + "/auth/keyring/callback",
  };
}
type Config = NonNullable<ReturnType<typeof settings>>;
type Purpose =
  | "native-start"
  | "native-link"
  | typeof sessionName
  | typeof flowName
  | typeof pendingName;

async function cookieKey(config: Config, purpose: Purpose) {
  const bytes = new TextEncoder();
  const secret = await crypto.subtle.importKey(
    "raw",
    bytes.encode(config.secret),
    "HKDF",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: bytes.encode(config.clientId),
        info: bytes.encode(config.origin + "/" + purpose),
      },
      secret,
      256,
    ),
  );
}

export async function seal(
  config: Config,
  purpose: Purpose,
  data: Record<string, string>,
  ttl: number,
) {
  if (ttl < 1 || ttl > 600) throw new Error("Invalid session lifetime");
  const value = await new EncryptJWT(data)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuer(config.origin)
    .setAudience(config.clientId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + ttl)
    .encrypt(await cookieKey(config, purpose));
  if (value.length > 3800) throw new Error("Cookie too large");
  return value;
}

export async function unseal(config: Config, purpose: Purpose, value?: string) {
  if (!value) return null;
  try {
    const { payload } = await jwtDecrypt(
      value,
      await cookieKey(config, purpose),
      {
        keyManagementAlgorithms: ["dir"],
        contentEncryptionAlgorithms: ["A256GCM"],
        issuer: config.origin,
        audience: config.clientId,
        requiredClaims: ["exp", "iat"],
        maxTokenAge: 600,
      },
    );
    return payload;
  } catch {
    return null;
  }
}

export async function browserSession(value?: string) {
  const config = settings();
  if (!config) return null;
  const data = await unseal(config, sessionName, value);
  if (
    !data ||
    typeof data.account !== "string" ||
    typeof data.subject !== "string" ||
    typeof data.token !== "string" ||
    typeof data.access !== "string"
  )
    return null;
  return {
    userId: data.account,
    subject: data.subject,
    token: data.token,
    access: data.access,
    expires: data.exp!,
  };
}
