import { NextRequest, NextResponse } from 'next/server';
import { resolveCountryCode } from '@/lib/countryAuth';
import { signedInCountrySession } from '@/lib/countryApiAuth';
import {
  portalAuthEnabled,
  portalAuthRequired,
  portalSessionCookieName,
  verifyPortalSession,
} from '@/lib/portalSession';
import { checkSlidingWindowRateLimit } from '@/lib/rateLimit';
import {
  AssistantBadAnswer,
  AssistantBusy,
  AssistantMisconfigured,
  AssistantTooMuchData,
  AssistantUnavailable,
  askAssistant,
  assistantEnabled,
} from '@/lib/assistant';
import { AssistantRequestSchema } from '@/utils/assistantContext';
import { getTenantCountryCodeFromEnv } from '@/utils/tenantCountry';
import { logger } from '@/utils/logger';
import type { CountryCode } from '@/types/thredds';

/** Requests per signed-in person in a window: enough to talk, not enough to tie up the model server */
const MAX_QUESTIONS = 20;
const WINDOW_MS = 10 * 60_000;
/** A view with every area and sector is well under this */
const MAX_BODY_BYTES = 200_000;

const noStore = { 'Cache-Control': 'no-store' };
const fail = (error: string, status: number, headers: Record<string, string> = {}) =>
  NextResponse.json({ error }, { status, headers: { ...noStore, ...headers } });

/**
 * Who is asking, for this country. Only someone signed in may use the helper, whether or not the country's
 * pages are public: with PORTAL_AUTH_REQUIRED only an Ocean Portal session for this country counts;
 * otherwise that, or the country's own session, checked for revocation like every protected route.
 */
async function signedInAs(request: NextRequest, countryCode: CountryCode): Promise<string | null> {
  if (portalAuthEnabled()) {
    const portal = await verifyPortalSession(request.cookies.get(portalSessionCookieName())?.value);
    if (portal && portal.countryCode === countryCode) return `portal:${portal.userId}`;
    if (portalAuthRequired()) return null;
  }
  const session = await signedInCountrySession(request, countryCode);
  return session ? `country:${countryCode}:${session.jti}` : null;
}

export async function POST(request: NextRequest) {
  if (!assistantEnabled()) return fail('The helper is not switched on.', 404);

  const countryCode = resolveCountryCode(request.nextUrl.searchParams.get('country'));
  if (!countryCode) return fail('Unknown country.', 400);
  // A deployment locked to one country answers for no other
  const tenant = getTenantCountryCodeFromEnv();
  if (tenant && countryCode !== tenant) return fail('Unknown country.', 404);

  const who = await signedInAs(request, countryCode);
  if (!who) return fail('Sign in to use the helper.', 401);

  const limit = await checkSlidingWindowRateLimit(`assistant:${who}`, {
    maxAttempts: MAX_QUESTIONS,
    windowMs: WINDOW_MS,
    lockoutMs: WINDOW_MS,
  });
  if (!limit.allowed) {
    return fail('Too many questions for now. Try again in a few minutes.', 429, {
      'Retry-After': String(limit.retryAfterSeconds ?? 600),
    });
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return fail('Too much data in the request.', 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail('The request is not JSON.', 400);
  }
  const parsed = AssistantRequestSchema.safeParse(body);
  if (!parsed.success) return fail('The request is not in the expected form.', 400);

  try {
    // A person who closes the panel or changes view stops their question taking a turn on the model
    const answer = await askAssistant(parsed.data, request.signal);
    const { problems: _problems, ...shown } = answer;
    return NextResponse.json(shown, { headers: noStore });
  } catch (error) {
    if (error instanceof AssistantBusy) {
      return fail('The helper is busy. Try again in a minute.', 503, { 'Retry-After': '60' });
    }
    if (error instanceof AssistantTooMuchData) {
      return fail('This view has too many figures for the helper. Select fewer areas.', 413);
    }
    if (error instanceof AssistantMisconfigured || error instanceof AssistantUnavailable) {
      logger.error(`[assistant] ${(error as Error).message}`);
      return fail('The helper is not available at the moment.', 503);
    }
    if (error instanceof AssistantBadAnswer) {
      logger.warn(`[assistant] ${error.message}`);
      return fail('The helper could not answer that. Try asking it another way.', 502);
    }
    logger.error('[assistant] failed', error);
    return fail('The helper could not answer. Try again.', 502);
  }
}
