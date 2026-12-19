import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import {
  AssistantAnswerSchema,
  checkAnswer,
  type AssistantRequest,
  type CheckedAnswer,
} from '@/utils/assistantContext';

/**
 * The AI helper's model call (TC13): one request per question, answered only from the figures the person is
 * looking at, in a structured reply that names every figure it used so the server can check them.
 *
 * Settings (server-side): ASSISTANT_ENABLED=true turns it on; ANTHROPIC_API_KEY (or another credential the
 * SDK reads) authenticates; ASSISTANT_MODEL overrides the model, ASSISTANT_EFFORT the effort.
 */

export function assistantEnabled(): boolean {
  return process.env.ASSISTANT_ENABLED === 'true';
}

const MODEL = () => process.env.ASSISTANT_MODEL?.trim() || 'claude-opus-5-5';
const EFFORT = (): 'low' | 'medium' | 'high' => {
  const value = process.env.ASSISTANT_EFFORT?.trim();
  return value === 'low' || value === 'high' ? value : 'medium';
};

/** Frozen, so it is cached across every question: nothing here may vary per request */
export const ASSISTANT_INSTRUCTIONS = `You are the helper inside the Pacific Disaster Impact & Exposure dashboard, used by national disaster and meteorological staff in Pacific countries. You explain the figures the person is looking at, in plain language.

Answer only from the dashboard data given to you below this text. It is the person's current view: a cyclone forecast's exposure (people and buildings under forecast winds, not damage), a post-disaster assessment (modelled damage and loss, not a field survey), or a scenario.

Rules:
- Every number you write must come from the data. Copy it from the data; you may round it for reading ("about 8,700"). List each figure you used in "figures" with its table ("totals", "areas" or "sectors"), the row name exactly as given (null for totals), the field name exactly as given, and the value exactly as given.
- You may add, compare or rank figures from the data, and say a share as a percentage; say that you worked it out.
- If the data cannot answer the question, say so in one or two sentences, set "unanswerable" to true, and say what the dashboard does show that might help. Never guess, never use outside knowledge for figures, never forecast what will happen.
- Keep the dashboard's caveats: exposure is not damage; modelled damage is an estimate; an old advisory is old; "No active cyclone" means no advisory newer than the limit has been received.
- Money is already in the currency and prices stated in the data; say which.
- Do not give instructions on whether to evacuate or how to respond; you may point to the response priorities shown in the data and to the issuing agency.
- Write short answers: two to six sentences, or a short list. Use the place names as given. Answer in the language of the question if you can; otherwise in English.`;

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic());

/** Thrown when the model declines; the route shows a plain message rather than an error */
export class AssistantRefusal extends Error {}

export async function askAssistant(request: AssistantRequest): Promise<CheckedAnswer> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...request.history.map(turn => ({ role: turn.role, content: turn.text })),
    { role: 'user', content: request.question },
  ];

  const response = await anthropic().beta.messages.parse({
    model: MODEL(),
    max_tokens: 16000,
    // A declined request is re-run on Anthropic's recommended fallback model instead of failing
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: EFFORT(), format: betaZodOutputFormat(AssistantAnswerSchema) },
    system: [
      { type: 'text', text: ASSISTANT_INSTRUCTIONS },
      {
        type: 'text',
        text: `Dashboard data (the person's current view):\n${JSON.stringify(request.context)}`,
        // The data stays the same across follow-up questions about the same view
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages,
  });

  if (response.stop_reason === 'refusal') throw new AssistantRefusal('declined');
  if (!response.parsed_output) {
    throw new Error(`No structured answer (stop reason ${response.stop_reason ?? 'unknown'})`);
  }
  return checkAnswer(response.parsed_output, request.context);
}
