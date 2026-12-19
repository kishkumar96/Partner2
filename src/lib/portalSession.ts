/**
 * Sign-in through the Ocean Portal (TC04). The portal, which this dashboard will be served under (same host),
 * sets one `session` cookie after login: an HS256 JWT signed with its SESSION_SECRET, holding `countryId`,
 * `userId` and `expiresAt`. With the portal's secret shared here, the dashboard accepts that cookie instead
 * of its own country passwords, so users sign in once, at the portal.
 *
 * Verified with Web Crypto, as countryAuth.ts verifies its own tokens: the same HMAC-SHA256 over
 * `header.payload` that `jose` signs with the secret's UTF-8 bytes, so no extra library and safe in the proxy.
 *
 * Settings (all server-side):
 *   PORTAL_AUTH_ENABLED=true        accept the portal's session (off by default)
 *   PORTAL_AUTH_REQUIRED=true       require it for every country page and country API, public or not
 *   PORTAL_SESSION_SECRET           the portal's SESSION_SECRET
 *   PORTAL_SESSION_COOKIE           the cookie's name, default "session"
 *   PORTAL_LOGIN_URL                where to send someone without a session, e.g. "/login" on the portal
 *   PORTAL_COUNTRY_IDS              how the portal's countryId maps to a country when it is not a code or
 *                                   slug, e.g. "12=VU,13=WS,14=TO,15=CK"
 *
 * The token carries no role, so it cannot give the separate Post-disaster permission (TC05) on its own.
 */
import { resolveCountryCode } from '@/lib/countryAuth';
import type { CountryCode } from '@/types/thredds';

export interface PortalSession {
  userId: string;
  /** As the portal sends it */
  countryId: string;
  /** The dashboard's country for it, or null when it maps to none */
  countryCode: CountryCode | null;
  /** Seconds since 1970 */
  expiresAt: number;
}

/** Turned on without a usable secret is a mistake that must stop startup, as other auth settings do */
export function validatePortalConfigOrThrow(): void {
  if (process.env.PORTAL_AUTH_ENABLED !== 'true') return;
  const secret = process.env.PORTAL_SESSION_SECRET ?? '';
  if (secret.length < 32) {
    throw new Error(
      'PORTAL_AUTH_ENABLED is true but PORTAL_SESSION_SECRET is missing or shorter than 32 characters.'
    );
  }
}

export function portalAuthEnabled(): boolean {
  return process.env.PORTAL_AUTH_ENABLED === 'true' && !!process.env.PORTAL_SESSION_SECRET;
}

export function portalAuthRequired(): boolean {
  return portalAuthEnabled() && process.env.PORTAL_AUTH_REQUIRED === 'true';
}

export function portalSessionCookieName(): string {
  return process.env.PORTAL_SESSION_COOKIE?.trim() || 'session';
}

export function portalLoginUrl(): string | null {
  return process.env.PORTAL_LOGIN_URL?.trim() || null;
}

/** The dashboard's country for a portal countryId: the configured map first, then a code or slug */
export function portalCountryCode(countryId: string): CountryCode | null {
  const map = process.env.PORTAL_COUNTRY_IDS ?? '';
  for (const pair of map.split(',')) {
    const [id, code] = pair.split('=').map(part => part?.trim());
    if (id && code && id === countryId) return resolveCountryCode(code);
  }
  return resolveCountryCode(countryId);
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function decodeJson(part: string): Record<string, unknown> | null {
  const bytes = base64UrlToBytes(part);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The portal session in a cookie value, or null when it is missing, malformed, not HS256, wrongly signed or
 * expired. Never throws.
 */
export async function verifyPortalSession(
  token: string | null | undefined,
  secret: string | null | undefined = process.env.PORTAL_SESSION_SECRET,
  nowMs: number = Date.now()
): Promise<PortalSession | null> {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;

  const header = decodeJson(headerPart);
  // Only the algorithm the portal signs with: "none" or any other is refused
  if (!header || header.alg !== 'HS256') return null;
  const signature = base64UrlToBytes(signaturePart);
  if (!signature) return null;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      signature as BufferSource,
      new TextEncoder().encode(`${headerPart}.${payloadPart}`)
    );
    if (!valid) return null;
  } catch {
    return null;
  }

  const payload = decodeJson(payloadPart);
  if (!payload) return null;
  const userId = payload.userId;
  const countryId = payload.countryId;
  const exp = payload.exp;
  if (typeof userId !== 'string' || !userId) return null;
  if (typeof countryId !== 'string' && typeof countryId !== 'number') return null;
  if (typeof exp !== 'number' || !Number.isFinite(exp) || exp * 1000 <= nowMs) return null;
  // The portal also writes its own expiry; the earlier of the two applies
  const expiresAtMs =
    typeof payload.expiresAt === 'string' ? Date.parse(payload.expiresAt) : Number.NaN;
  if (Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs) return null;

  const id = String(countryId);
  return { userId, countryId: id, countryCode: portalCountryCode(id), expiresAt: exp };
}
