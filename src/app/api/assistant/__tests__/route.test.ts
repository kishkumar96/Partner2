/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';

jest.mock('@/lib/assistant', () => {
  class AssistantRefusal extends Error {}
  return {
    AssistantRefusal,
    assistantEnabled: () => process.env.ASSISTANT_ENABLED === 'true',
    askAssistant: jest.fn(),
  };
});
jest.mock('@/lib/rateLimit', () => ({
  checkSlidingWindowRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
}));
jest.mock('@/lib/countryAuth', () => ({
  getCountryAuthCookieName: (slug: string) => `__Host-country_auth_${slug}`,
  getCountrySlugFromCode: (code: string) => (code === 'VU' ? 'vanuatu' : 'samoa'),
  resolveCountryCode: (value: string | null) => (value === 'VU' || value === 'WS' ? value : null),
  verifyCountrySessionToken: async (token: string) => token === 'good-session',
}));

import { POST } from '../route';
import { AssistantRefusal, askAssistant } from '@/lib/assistant';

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

const post = (payload: unknown, cookie?: string, country = 'VU') =>
  POST(
    new NextRequest(`https://h/partner2/api/assistant?country=${country}`, {
      method: 'POST',
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie: `__Host-country_auth_vanuatu=${cookie}` } : {}),
      },
    })
  );

describe('POST /api/assistant (TC13)', () => {
  beforeEach(() => {
    process.env.ASSISTANT_ENABLED = 'true';
    (askAssistant as jest.Mock).mockReset();
  });
  afterAll(() => delete process.env.ASSISTANT_ENABLED);

  it('is not there while switched off', async () => {
    delete process.env.ASSISTANT_ENABLED;
    expect((await post(body, 'good-session')).status).toBe(404);
  });

  it('answers only someone signed in for that country', async () => {
    expect((await post(body)).status).toBe(401);
    expect((await post(body, 'forged')).status).toBe(401);
    expect(askAssistant).not.toHaveBeenCalled();
  });

  it('returns the checked answer', async () => {
    (askAssistant as jest.Mock).mockResolvedValue({
      answer: 'About 900 people.',
      figures: [],
      unanswerable: false,
      warnings: [],
    });
    const response = await post(body, 'good-session');
    expect(response.status).toBe(200);
    expect((await response.json()).answer).toBe('About 900 people.');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect((askAssistant as jest.Mock).mock.calls[0][0].question).toBe(
      'How many people are exposed?'
    );
  });

  it('refuses a request not in the expected form, or not JSON', async () => {
    expect((await post({ ...body, question: '' }, 'good-session')).status).toBe(400);
    expect(
      (await post({ ...body, context: { ...body.context, view: 'x' } }, 'good-session')).status
    ).toBe(400);
    expect((await post('not json', 'good-session')).status).toBe(400);
    expect((await post(body, 'good-session', 'XX')).status).toBe(400);
  });

  it('says plainly when the model declines', async () => {
    (askAssistant as jest.Mock).mockRejectedValue(new AssistantRefusal('declined'));
    const response = await post(body, 'good-session');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ unanswerable: true });
  });
});
