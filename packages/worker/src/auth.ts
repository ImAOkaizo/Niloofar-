import type { ErrorCode } from "@niloofar/core";

/** Result of authenticating an incoming API request. */
export type AuthCheckResult =
  | { ok: true }
  | { ok: false; status: 401 | 500; code: ErrorCode };

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return new Uint8Array(digest);
}

/** Compare two secrets in constant time via fixed-length SHA-256 digests. */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < hashA.length; i += 1) {
    diff |= (hashA[i] ?? 0) ^ (hashB[i] ?? 0);
  }
  return diff === 0;
}

function extractBearerToken(headerValue: string | null): string | null {
  if (headerValue === null) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  if (match === null) {
    return null;
  }
  const token = match[1];
  return token !== undefined && token.length > 0 ? token : null;
}

/** Verify `Authorization: Bearer <API_TOKEN>` before touching the database. */
export async function authorizeBearerRequest(
  request: Request,
  expectedToken: string | undefined,
): Promise<AuthCheckResult> {
  const serverToken = expectedToken?.trim() ?? "";
  if (serverToken.length === 0) {
    // Fail closed if the Worker secret is not configured.
    return { ok: false, status: 500, code: "err.unexpected" };
  }

  const candidate = extractBearerToken(request.headers.get("authorization"));
  if (candidate === null) {
    return { ok: false, status: 401, code: "err.unauthorized" };
  }

  const matches = await constantTimeEqual(candidate, serverToken);
  if (!matches) {
    return { ok: false, status: 401, code: "err.unauthorized" };
  }

  return { ok: true };
}
