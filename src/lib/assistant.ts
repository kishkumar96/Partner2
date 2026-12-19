import { z } from 'zod';
import {
  AssistantAnswerSchema,
  renderAnswer,
  type AssistantRequest,
  type CheckedAnswer,
} from '@/utils/assistantContext';
import { createThreddsGate, ThreddsBusyError } from '@/utils/threddsGate';

/**
 * The AI helper's model call (TC13), on a self-hosted Ollama server with an open model: one request per
 * question, answered only from the figures the person is looking at, in a structured reply whose figures the
 * server fills in from those figures (renderAnswer). No data leaves SPC's network.
 *
 * Settings (server-side; see docs/AI_HELPER.md):
 *   ASSISTANT_ENABLED=true          the route answers
 *   ASSISTANT_OLLAMA_URL            Ollama's address on the private network, e.g. http://ollama:11434
 *   ASSISTANT_MODEL                 the model tag, pinned to a tested version, e.g. qwen2.5:14b-instruct-q4_K_M
 *   ASSISTANT_NUM_CTX               context size in tokens (default 16384)
 *   ASSISTANT_NUM_PREDICT           most tokens an answer may have (default 1024)
 *   ASSISTANT_TIMEOUT_MS            one deadline for the whole question: waiting, answering, any retry (90000)
 *   ASSISTANT_MAX_CONCURRENT        questions sent to Ollama at once (default 1)
 *   ASSISTANT_MAX_QUEUE             questions that may wait; more are turned away (default 8)
 *   ASSISTANT_KEEP_ALIVE            how long Ollama keeps the model loaded (default 30m)
 *   ASSISTANT_OLLAMA_TOKEN          optional bearer token, when Ollama sits behind an authenticating proxy
 */

export function assistantEnabled(): boolean {
  return process.env.ASSISTANT_ENABLED === 'true';
}

const int = (name: string, fallback: number, min: number, max: number): number => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
};

export function assistantConfig() {
  return {
    url: (process.env.ASSISTANT_OLLAMA_URL?.trim() || 'http://ollama:11434').replace(/\/+$/, ''),
    model: process.env.ASSISTANT_MODEL?.trim() ?? '',
    numCtx: int('ASSISTANT_NUM_CTX', 16384, 2048, 262144),
    numPredict: int('ASSISTANT_NUM_PREDICT', 1024, 128, 8192),
    timeoutMs: int('ASSISTANT_TIMEOUT_MS', 90_000, 5_000, 600_000),
    maxConcurrent: int('ASSISTANT_MAX_CONCURRENT', 1, 1, 16),
    maxQueue: int('ASSISTANT_MAX_QUEUE', 8, 0, 100),
    keepAlive: process.env.ASSISTANT_KEEP_ALIVE?.trim() || '30m',
    token: process.env.ASSISTANT_OLLAMA_TOKEN?.trim() || null,
  };
}

/** The helper is switched on but cannot run as configured (no model named) */
export class AssistantMisconfigured extends Error {}
/** Too many questions waiting, or the deadline passed while waiting or answering */
export class AssistantBusy extends Error {}
/** Ollama could not be reached or answered with an error */
export class AssistantUnavailable extends Error {}
/** The view has more figures than the model's context can hold */
export class AssistantTooMuchData extends Error {}
/** Ollama answered, but not in the required form */
export class AssistantBadAnswer extends Error {}

/** Frozen: nothing here may vary per request */
export const ASSISTANT_INSTRUCTIONS = `You are the helper inside the Pacific Disaster Impact & Exposure dashboard, used by national disaster and meteorological staff in Pacific countries. You explain the figures the person is looking at, in plain language.

Answer only from the dashboard data in the next message. It is the person's current view: a cyclone forecast's exposure (people and buildings under forecast winds, not damage), a post-disaster assessment (modelled damage and loss, not a field survey), or past events.

How to write figures:
- Never type a number yourself. Write every figure as a placeholder [[1]], [[2]], ... and list it in "figures" with the same id. The dashboard fills in the value from the data.
- kind "value": one figure. Give its table ("totals", "areas" or "sectors"), the row name exactly as given (null for totals) and the field name exactly as given.
- kind "share": a percentage. Give the part as table/row/field and the whole in "of" (usually the same field in the totals).
- kind "sum": a figure added up over several rows. Give the table, the field and the row names in "rows".
- Put a figure of an area in a sentence that names that area.
- For fields you do not use, give null ("of" and "rows").

Rules:
- If the data cannot answer the question, say so in one or two sentences, set "unanswerable" to true, and say what the dashboard does show that might help. Never guess, never use outside knowledge for figures, never forecast what will happen.
- Keep the dashboard's caveats: exposure is not damage; modelled damage is an estimate; an old advisory is old; "No active cyclone" means no advisory newer than the limit has been received.
- Money is in the currency and prices named in the field names.
- Do not tell people whether to evacuate or how to respond; you may point to the issuing agency.
- Two to six sentences, or a short list. Use place names as given. Answer in the language of the question if you can; otherwise in English.`;

/** The JSON schema Ollama constrains the reply to */
const ANSWER_FORMAT = z.toJSONSchema(AssistantAnswerSchema);

let gate: ReturnType<typeof createThreddsGate> | null = null;
let gateKey = '';
function questionGate(maxConcurrent: number, maxQueue: number) {
  const key = `${maxConcurrent}:${maxQueue}`;
  if (!gate || gateKey !== key) {
    // The same bounded queue that protects THREDDS: a few at once, a few waiting, the rest turned away
    gate = createThreddsGate(maxConcurrent, maxQueue);
    gateKey = key;
  }
  return gate;
}

/** Characters per token, low on purpose so the estimate errs towards "too much" */
const CHARS_PER_TOKEN = 3;

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

async function chat(
  config: ReturnType<typeof assistantConfig>,
  messages: ChatMessage[],
  signal: AbortSignal
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${config.url}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        format: ANSWER_FORMAT,
        stream: false,
        keep_alive: config.keepAlive,
        options: { temperature: 0, num_ctx: config.numCtx, num_predict: config.numPredict },
      }),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw new AssistantBusy('deadline passed while answering');
    throw new AssistantUnavailable(`Ollama not reachable: ${(error as Error).message}`);
  }
  // Ollama answers 503 when its own queue is full
  if (response.status === 503) throw new AssistantBusy('Ollama is overloaded');
  if (!response.ok) {
    throw new AssistantUnavailable(`Ollama answered ${response.status}`);
  }
  const payload = (await response.json().catch(() => null)) as {
    message?: { content?: string };
    done_reason?: string;
  } | null;
  if (payload?.done_reason === 'length') {
    throw new AssistantBadAnswer('the answer was cut off at ASSISTANT_NUM_PREDICT tokens');
  }
  try {
    return JSON.parse(payload?.message?.content ?? '');
  } catch {
    throw new AssistantBadAnswer('the reply was not JSON');
  }
}

export async function askAssistant(
  request: AssistantRequest,
  outerSignal?: AbortSignal
): Promise<CheckedAnswer> {
  const config = assistantConfig();
  if (!config.model) throw new AssistantMisconfigured('ASSISTANT_MODEL is not set');

  const data = `Dashboard data (the person's current view):\n${JSON.stringify(request.context)}`;
  const history = request.history.map(turn => ({ role: turn.role, content: turn.text }));
  const messages: ChatMessage[] = [
    // Ollama's guide advises giving the schema in the prompt as well as in `format`
    {
      role: 'system',
      content: `${ASSISTANT_INSTRUCTIONS}\n\nReply with JSON matching this schema:\n${JSON.stringify(ANSWER_FORMAT)}`,
    },
    { role: 'system', content: data },
    ...history,
    { role: 'user', content: request.question },
  ];
  // Ollama drops what does not fit without saying so; refuse instead of answering from part of the data
  const inputChars = messages.reduce((n, m) => n + m.content.length, 0);
  if (inputChars / CHARS_PER_TOKEN > config.numCtx - config.numPredict) {
    throw new AssistantTooMuchData('the view does not fit in ASSISTANT_NUM_CTX');
  }

  // One deadline for waiting in the queue, answering and any retry
  const deadline = AbortSignal.timeout(config.timeoutMs);
  const signal = outerSignal ? AbortSignal.any([deadline, outerSignal]) : deadline;
  let release: () => void;
  try {
    release = await questionGate(config.maxConcurrent, config.maxQueue).acquire(signal);
  } catch (error) {
    if (error instanceof ThreddsBusyError) throw new AssistantBusy('queue full');
    throw new AssistantBusy('deadline passed while waiting');
  }

  try {
    const first = AssistantAnswerSchema.safeParse(await chat(config, messages, signal));
    if (!first.success) throw new AssistantBadAnswer('the reply was not in the required form');
    const checked = renderAnswer(first.data, request.context);
    if (checked.problems.length === 0) return checked;

    // One retry, told what was wrong; the second answer is shown with its warnings if it still has problems
    const retry = AssistantAnswerSchema.safeParse(
      await chat(
        config,
        [
          ...messages,
          { role: 'assistant', content: JSON.stringify(first.data) },
          {
            role: 'user',
            content: `Your answer could not be checked: ${checked.problems.join('; ')}. Answer again, following the rules for writing figures.`,
          },
        ],
        signal
      )
    );
    return retry.success ? renderAnswer(retry.data, request.context) : checked;
  } finally {
    release();
  }
}

/** For /api/health: whether Ollama answers and has the configured model */
export async function assistantHealth(): Promise<{ ok: boolean; detail: string }> {
  const config = assistantConfig();
  if (!config.model) return { ok: false, detail: 'ASSISTANT_MODEL is not set' };
  try {
    const response = await fetch(`${config.url}/api/tags`, {
      headers: config.token ? { Authorization: `Bearer ${config.token}` } : {},
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return { ok: false, detail: `Ollama answered ${response.status}` };
    const tags = (await response.json()) as { models?: Array<{ name?: string }> };
    const present = (tags.models ?? []).some(m => m.name === config.model);
    return present
      ? { ok: true, detail: `${config.model} available` }
      : { ok: false, detail: `${config.model} is not pulled on Ollama` };
  } catch {
    return { ok: false, detail: 'Ollama not reachable' };
  }
}
