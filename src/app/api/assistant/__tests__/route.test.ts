/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

jest.mock('@/lib/assistant', () => {
  class AssistantBusy extends Error {}
  class AssistantUnavailable extends Error {}
  class AssistantMisconfigured extends Error {}
  class AssistantTooMuchData extends Error {}
  class AssistantBadAnswer extends Error {}
  return {
    AssistantBusy,
    AssistantUnavailable,
    AssistantMisconfigured,
    AssistantTooMuchData,
    AssistantBadAnswer,
    assistantEnabled: () => process.env.ASSISTANT_ENABLED === 'true',
    askAssistant: jest.fn(),
  };
});
jest.mock('@/lib/rateLimit', () => ({
  checkSlidingWindowRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
}));
jest.mock('@/lib/countryAuth', () => ({
  resolveCountryCode: (value: string | null) => (value === 'VU' || value === 'WS' ? value : null),
}));
// A country session counts only when it passes every check, revocation included
const countrySession = jest.fn();
jest.mock('@/lib/countryApiAuth', () => ({
  signedInCountrySession: (...args: unknown[]) => countrySession(...args),
}));
const portalSession = jest.fn();
jest.mock('@/lib/portalSession', () => ({
  portalAuthEnabled: () => process.env.PORTAL_AUTH_ENABLED === 'true',
  portalAuthRequired: () => process.env.PORTAL_AUTH_REQUIRED === 'true',
  portalSessionCookieName: () => 'session',
  verifyPortalSession: (...args: unknown[]) => portalSession(...args),
}));
jest.mock('@/utils/tenantCountry', () => ({
  getTenantCountryCodeFromEnv: () => process.env.TEST_TENANT ?? null,
}));

import { POST } from '../route';
import { AssistantBusy, AssistantTooMuchData, askAssistant } from '@/lib/assistant';

const body = {
  context: {
    country: 'Vanuatu',
    view: 'forecast',
    eventName: 'TC Xavier',
    advisory: null,
    status: null,
    currency: 'Values in VUV.',
    areaWord: 'Provinces',
    totals: { 'People exposed to forecast winds': 900 },
    areas: [],
    sectors: [],
    notes: [],
  },
  history: [],
  question: 'How many people are exposed?',
};

const post = (payload: unknown, country = 'VU') =>
  POST(
    new NextRequest(`https://h/partner2/api/assistant?country=${country}`, {
      method: 'POST',
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      headers: { 'content-type': 'application/json' },
    })
  );

const answer = {
  answer: 'About 900 people.',
  figures: [],
  unanswerable: false,
  warnings: [],
  problems: ['x'],
};

describe('POST /api/assistant (TC13)', () => {
  beforeEach(() => {
    process.env.ASSISTANT_ENABLED = 'true';
    (askAssistant as jest.Mock).mockReset().mockResolvedValue(answer);
    countrySession.mockReset().mockResolvedValue({ jti: 'j1' });
    portalSession.mockReset().mockResolvedValue(null);
  });
  afterEach(() => {
    for (const key of [
      'ASSISTANT_ENABLED',
      'PORTAL_AUTH_ENABLED',
      'PORTAL_AUTH_REQUIRED',
      'TEST_TENANT',
    ])
      delete process.env[key];
  });

  it('is not there while switched off', async () => {
    delete process.env.ASSISTANT_ENABLED;
    expect((await post(body)).status).toBe(404);
  });

  it('answers a signed-in person, without the internal list of problems', async () => {
    const response = await post(body);
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.answer).toBe('About 900 people.');
    expect(json.problems).toBeUndefined();
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('refuses anyone without a valid, unrevoked session', async () => {
    countrySession.mockResolvedValue(null);
    expect((await post(body)).status).toBe(401);
    expect(askAssistant).not.toHaveBeenCalled();
  });

  it('with portal sign-in required, accepts only a portal session for this country', async () => {
    process.env.PORTAL_AUTH_ENABLED = 'true';
    process.env.PORTAL_AUTH_REQUIRED = 'true';
    // A country password session is not enough
    expect((await post(body)).status).toBe(401);
    portalSession.mockResolvedValue({ userId: 'u1', countryCode: 'WS' });
    expect((await post(body)).status).toBe(401);
    portalSession.mockResolvedValue({ userId: 'u1', countryCode: 'VU' });
    expect((await post(body)).status).toBe(200);
  });

  it('answers for no other country than a locked tenant', async () => {
    process.env.TEST_TENANT = 'WS';
    expect((await post(body, 'VU')).status).toBe(404);
  });

  it('refuses a request not in the expected form, or not JSON', async () => {
    expect((await post({ ...body, question: '' })).status).toBe(400);
    expect((await post('not json')).status).toBe(400);
    expect((await post(body, 'XX')).status).toBe(400);
  });

  it('explains a busy model or a view too large', async () => {
    (askAssistant as jest.Mock).mockRejectedValue(new AssistantBusy('queue full'));
    const busy = await post(body);
    expect(busy.status).toBe(503);
    expect(busy.headers.get('retry-after')).toBe('60');
    (askAssistant as jest.Mock).mockRejectedValue(new AssistantTooMuchData('too big'));
    expect((await post(body)).status).toBe(413);
  });
});
