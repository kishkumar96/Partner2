/**
 * @jest-environment node
 */
jest.mock('next/server', () => {
  class MockNextResponse {
    status: number;
    type: 'next' | 'redirect' | 'json' | 'response';
    location?: string;
    headers: { set: jest.Mock };

    constructor(_body?: unknown, init?: { status?: number }) {
      this.status = init?.status ?? 200;
      this.type = 'response';
      this.headers = { set: jest.fn() };
    }

    static next() {
      return {
        status: 200,
        type: 'next' as const,
        headers: { set: jest.fn() },
      };
    }

    static redirect(url: URL) {
      return {
        status: 307,
        type: 'redirect' as const,
        location: url.toString(),
        headers: { set: jest.fn() },
      };
    }

    static json(_body: unknown, init?: { status?: number }) {
      return {
        status: init?.status ?? 200,
        type: 'json' as const,
        headers: { set: jest.fn() },
      };
    }
  }

  return { NextResponse: MockNextResponse };
});

jest.mock('@/lib/securityConfig', () => ({
  validateSecurityConfigOrThrow: jest.fn(),
}));

jest.mock('@/utils/tenantCountry', () => ({
  getTenantCountryCodeFromEnv: jest.fn(),
  getTenantCountrySlugFromEnv: jest.fn(),
}));

jest.mock('@/lib/countryAuth', () => ({
  getCountryAuthCookieName: jest.fn(() => '__Host-country_auth_vanuatu'),
  getCountryAuthSecret: jest.fn(() => 'abcdefghijklmnopqrstuvwxyz123456'),
  getCountrySlugFromCode: jest.fn((code: string) =>
    code === 'VU' ? 'vanuatu' : code === 'WS' ? 'samoa' : 'tonga'
  ),
  isCountryAuthMisconfigured: jest.fn(() => false),
  isCountryProtected: jest.fn((code: string) => code === 'VU'),
  resolveCountryCode: jest.fn((value: string | null) => {
    if (!value) return null;
    const normalized = value.toUpperCase();
    if (normalized === 'VU') return 'VU';
    if (normalized === 'WS') return 'WS';
    return null;
  }),
  verifyCountrySessionToken: jest.fn(async () => true),
}));

import { createHmac } from 'node:crypto';
import { proxy } from '@/proxy';

/** TC04: signing in at the Ocean Portal opens the dashboard for that user's country */
const SECRET = 'p'.repeat(64);
const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');
function portalToken(countryId: string, secret = SECRET): string {
  const head = b64url(JSON.stringify({ alg: 'HS256' }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(
    JSON.stringify({
      countryId,
      userId: 'u-1',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      iat: now,
      exp: now + 3600,
    })
  );
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest();
  return `${head}.${body}.${b64url(sig)}`;
}

type Res = { status: number; type?: string; location?: string };
const request = (url: string, portalCookie?: string) => {
  const parsed = new URL(url);
  return {
    nextUrl: {
      pathname: parsed.pathname,
      searchParams: parsed.searchParams,
      origin: parsed.origin,
      clone: () => new URL(parsed.toString()),
    },
    url,
    headers: { get: () => null },
    cookies: {
      get: (name: string) =>
        name === 'session' && portalCookie ? { value: portalCookie } : undefined,
    },
  } as any;
};

describe('Ocean Portal sign-in in the proxy', () => {
  const realFetch = global.fetch;
  beforeEach(() => {
    // The country-password probe always fails here: only the portal session can let anyone in
    global.fetch = jest.fn(async () => ({ ok: false })) as any;
    process.env.PORTAL_AUTH_ENABLED = 'true';
    process.env.PORTAL_SESSION_SECRET = SECRET;
  });
  afterEach(() => {
    global.fetch = realFetch;
    for (const key of [
      'PORTAL_AUTH_ENABLED',
      'PORTAL_AUTH_REQUIRED',
      'PORTAL_SESSION_SECRET',
      'PORTAL_LOGIN_URL',
    ])
      delete process.env[key];
  });

  it('opens a protected country for a portal session of that country, without its password', async () => {
    const res = (await proxy(request('http://h/vanuatu', portalToken('VU')))) as unknown as Res;
    expect(res.type).toBe('next');
    // Without it, the country password is still asked for
    const without = (await proxy(request('http://h/vanuatu'))) as unknown as Res;
    expect(without.location).toContain('/vanuatu/login');
  });

  it('does not accept a session signed with another secret', async () => {
    const res = (await proxy(
      request('http://h/vanuatu', portalToken('VU', 'x'.repeat(64)))
    )) as unknown as Res;
    expect(res.location).toContain('/vanuatu/login');
  });

  it('when required: sends people without a session to the portal login, and others to their own country', async () => {
    process.env.PORTAL_AUTH_REQUIRED = 'true';
    process.env.PORTAL_LOGIN_URL = '/login';
    const none = (await proxy(request('http://h/samoa'))) as unknown as Res;
    expect(none.location).toBe('http://h/login');
    const other = (await proxy(request('http://h/samoa', portalToken('VU')))) as unknown as Res;
    expect(other.location).toBe('http://h/vanuatu');
    const own = (await proxy(request('http://h/samoa', portalToken('WS')))) as unknown as Res;
    expect(own.type).toBe('next');
  });

  it('when required: sends the old password page to the portal login', async () => {
    process.env.PORTAL_AUTH_REQUIRED = 'true';
    process.env.PORTAL_LOGIN_URL = '/login';
    const res = (await proxy(request('http://h/vanuatu/login'))) as unknown as Res;
    expect(res.location).toBe('http://h/login');
  });

  it('when required: answers country APIs with 401 without a matching session', async () => {
    process.env.PORTAL_AUTH_REQUIRED = 'true';
    const none = (await proxy(request('http://h/api/buildings?country=WS'))) as unknown as Res;
    expect(none.status).toBe(401);
    const own = (await proxy(
      request('http://h/api/buildings?country=WS', portalToken('WS'))
    )) as unknown as Res;
    expect(own.type).toBe('next');
  });

  it('changes nothing while switched off', async () => {
    delete process.env.PORTAL_AUTH_ENABLED;
    const res = (await proxy(request('http://h/vanuatu', portalToken('VU')))) as unknown as Res;
    expect(res.location).toContain('/vanuatu/login');
  });
});
