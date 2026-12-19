import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import {
  getCountryAuthCookieName,
  getCountrySlugFromCode,
  resolveCountryCode,
  verifyCountrySessionToken,
} from '@/lib/countryAuth';
import {
  portalAuthEnabled,
  portalSessionCookieName,
  verifyPortalSession,
} from '@/lib/portalSession';
import { checkSlidingWindowRateLimit } from '@/lib/rateLimit';
import { AssistantRefusal, askAssistant, assistantEnabled } from '@/lib/assistant';
import { AssistantRequestSchema } from '@/utils/assistantContext';
import { logger } from '@/utils/logger';

/** Requests per signed-in person in a window: enough to talk, not enough to run up a bill */
const MAX_QUESTIONS = 20;
const WINDOW_MS = 10 * 60_000;
/** A view with every area and sector is well under this */
const MAX_BODY_BYTES = 200_000;

const noStore = { 'Cache-Control': 'no-store' };

/**
 * Who is asking, for this country: only someone signed in (Ocean Portal session, or the country's own
 * session cookie) may use the helper, whether or not the country's pages are public. Null when nobody is.
 */
async function signedInAs(request: NextRequest, countryCode: string): Promise<string | null> {
  if (portalAuthEnabled()) {
    const portal = await verifyPortalSession(request.cookies.get(portalSessionCookieName())?.value);
    if (portal && portal.countryCode === countryCode) return `portal:${portal.userId}`;
  }
  const slug = getCountrySlugFromCode(countryCode as never);
  const cookie = request.cookies.get(getCountryAuthCookieName(slug))?.value;
  if (cookie && (await verifyCountrySessionToken(cookie, slug))) {
    return `country:${countryCode}:${cookie.slice(-16)}`;
  }
  return null;
}

export async function POST(request: NextRequest) {
  if (!assistantEnabled()) {
    return NextResponse.json(
      { error: 'The helper is not switched on.' },
      { status: 404, headers: noStore }
    );
  }

  const countryCode = resolveCountryCode(request.nextUrl.searchParams.get('country'));
  if (!countryCode) {
    return NextResponse.json({ error: 'Unknown country.' }, { status: 400, headers: noStore });
  }
  const who = await signedInAs(request, countryCode);
  if (!who) {
    return NextResponse.json(
      { error: 'Sign in to use the helper.' },
      { status: 401, headers: noStore }
    );
  }

  const limit = await checkSlidingWindowRateLimit(`assistant:${who}`, {
    maxAttempts: MAX_QUESTIONS,
    windowMs: WINDOW_MS,
    lockoutMs: WINDOW_MS,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many questions for now. Try again in a few minutes.' },
      {
        status: 429,
        headers: { ...noStore, 'Retry-After': String(limit.retryAfterSeconds ?? 600) },
      }
    );
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: 'Too much data in the request.' },
      { status: 413, headers: noStore }
    );
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json(
      { error: 'The request is not JSON.' },
      { status: 400, headers: noStore }
    );
  }
  const parsed = AssistantRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'The request is not in the expected form.' },
      { status: 400, headers: noStore }
    );
  }

  try {
    const answer = await askAssistant(parsed.data);
    return NextResponse.json(answer, { headers: noStore });
  } catch (error) {
    if (error instanceof AssistantRefusal) {
      return NextResponse.json(
        {
          answer: 'The helper cannot answer that question. Try asking about the figures on screen.',
          figures: [],
          unanswerable: true,
          warnings: [],
        },
        { headers: noStore }
      );
    }
    if (error instanceof Anthropic.RateLimitError) {
      logger.warn('[assistant] model rate limited');
      return NextResponse.json(
        { error: 'The helper is busy. Try again shortly.' },
        { status: 503, headers: noStore }
      );
    }
    if (error instanceof Anthropic.AuthenticationError) {
      logger.error('[assistant] model credentials rejected');
      return NextResponse.json(
        { error: 'The helper is not set up correctly.' },
        { status: 503, headers: noStore }
      );
    }
    if (error instanceof Anthropic.APIError) {
      logger.error(`[assistant] model error ${error.status}`);
      return NextResponse.json(
        { error: 'The helper could not answer. Try again.' },
        { status: 502, headers: noStore }
      );
    }
    logger.error('[assistant] failed', error);
    return NextResponse.json(
      { error: 'The helper could not answer. Try again.' },
      { status: 502, headers: noStore }
    );
  }
}
