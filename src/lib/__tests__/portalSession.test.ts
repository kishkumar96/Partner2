/**
 * @jest-environment node
 */
import { createHmac } from 'node:crypto';
import {
  portalCountryCode,
  validatePortalConfigOrThrow,
  verifyPortalSession,
} from '../portalSession';

const SECRET = 'a'.repeat(64);
const NOW = Date.parse('2026-12-20T00:00:00Z');

const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

/** A token as the Ocean Portal's session.ts makes it (jose SignJWT, HS256, the secret's UTF-8 bytes) */
function portalToken(
  payload: Record<string, unknown>,
  { secret = SECRET, alg = 'HS256' }: { secret?: string; alg?: string } = {}
): string {
  const head = b64url(JSON.stringify({ alg }));
  const body = b64url(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(`${head}.${body}`).digest();
  return `${head}.${body}.${b64url(signature)}`;
}

const valid = {
  countryId: 'VU',
  userId: 'u-17',
  expiresAt: new Date(NOW + 3_600_000).toISOString(),
  iat: NOW / 1000,
  exp: NOW / 1000 + 3600,
};

describe('Ocean Portal session (TC04)', () => {
  afterEach(() => {
    delete process.env.PORTAL_COUNTRY_IDS;
    delete process.env.PORTAL_AUTH_ENABLED;
    delete process.env.PORTAL_SESSION_SECRET;
  });

  it('accepts the portal’s token and reads its user and country', async () => {
    expect(await verifyPortalSession(portalToken(valid), SECRET, NOW)).toEqual({
      userId: 'u-17',
      countryId: 'VU',
      countryCode: 'VU',
      expiresAt: NOW / 1000 + 3600,
    });
  });

  it('refuses another secret, a changed payload, another algorithm and rubbish', async () => {
    expect(
      await verifyPortalSession(portalToken(valid, { secret: 'b'.repeat(64) }), SECRET, NOW)
    ).toBeNull();
    const [head, , sig] = portalToken(valid).split('.');
    const forged = `${head}.${b64url(JSON.stringify({ ...valid, countryId: 'WS' }))}.${sig}`;
    expect(await verifyPortalSession(forged, SECRET, NOW)).toBeNull();
    expect(await verifyPortalSession(portalToken(valid, { alg: 'none' }), SECRET, NOW)).toBeNull();
    expect(await verifyPortalSession(portalToken(valid, { alg: 'HS512' }), SECRET, NOW)).toBeNull();
    for (const bad of ['', 'a.b', 'a.b.c', '...', undefined, null]) {
      expect(await verifyPortalSession(bad, SECRET, NOW)).toBeNull();
    }
    expect(await verifyPortalSession(portalToken(valid), '', NOW)).toBeNull();
  });

  it('refuses an expired session, by exp or by the portal’s own expiresAt', async () => {
    expect(
      await verifyPortalSession(portalToken({ ...valid, exp: NOW / 1000 - 1 }), SECRET, NOW)
    ).toBeNull();
    expect(
      await verifyPortalSession(
        portalToken({ ...valid, expiresAt: new Date(NOW - 1).toISOString() }),
        SECRET,
        NOW
      )
    ).toBeNull();
    expect(
      await verifyPortalSession(portalToken({ ...valid, exp: undefined }), SECRET, NOW)
    ).toBeNull();
  });

  it('needs a user and a country', async () => {
    expect(
      await verifyPortalSession(portalToken({ ...valid, userId: '' }), SECRET, NOW)
    ).toBeNull();
    expect(
      await verifyPortalSession(portalToken({ ...valid, countryId: undefined }), SECRET, NOW)
    ).toBeNull();
  });

  it('maps the portal’s countryId by the configured ids, then as a code or slug', () => {
    expect(portalCountryCode('VU')).toBe('VU');
    expect(portalCountryCode('samoa')).toBe('WS');
    expect(portalCountryCode('12')).toBeNull();
    process.env.PORTAL_COUNTRY_IDS = '12=VU, 15=CK';
    expect(portalCountryCode('12')).toBe('VU');
    expect(portalCountryCode('15')).toBe('CK');
  });

  it('stops startup when switched on without a usable secret', () => {
    expect(() => validatePortalConfigOrThrow()).not.toThrow();
    process.env.PORTAL_AUTH_ENABLED = 'true';
    expect(() => validatePortalConfigOrThrow()).toThrow(/PORTAL_SESSION_SECRET/);
    process.env.PORTAL_SESSION_SECRET = 'short';
    expect(() => validatePortalConfigOrThrow()).toThrow();
    process.env.PORTAL_SESSION_SECRET = SECRET;
    expect(() => validatePortalConfigOrThrow()).not.toThrow();
  });
});
