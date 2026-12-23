/**
 * What the AI helper's model is told (TC13), shared by both places it can run: the server's Ollama
 * (src/lib/assistant.ts) and the browser's WebGPU engine (the device test, AssistantDeviceLab). The same
 * instructions, answer schema and checks apply wherever the model runs.
 */
import { z } from 'zod';
import { AssistantAnswerSchema, type AssistantRequest } from '@/utils/assistantContext';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

/** Frozen: nothing here may vary per request */
export const ASSISTANT_INSTRUCTIONS = `You are the helper inside the Pacific Disaster Impact & Exposure dashboard, used by national disaster and meteorological staff in Pacific countries. You explain the figures the person is looking at, in plain language.

Answer only from the dashboard data in the next message. It is the person's current view: a cyclone forecast's exposure (people and buildings under forecast winds, not damage), a post-disaster assessment (modelled damage and loss, not a field survey), past events, or a hazard scenario (modelled losses for one sea-level rise and return period, for planning: not a forecast or a past event).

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

/** The JSON schema the model's reply is constrained to (Ollama `format`, WebLLM `response_format`) */
export const ANSWER_FORMAT = z.toJSONSchema(AssistantAnswerSchema);

/** The messages for one question: instructions with the schema, the view's data, the conversation so far */
export function buildAssistantMessages(request: AssistantRequest): ChatMessage[] {
  return [
    // One system message: WebLLM accepts only one, first. Ollama's guide advises giving the schema in the
    // prompt as well as in `format`.
    {
      role: 'system',
      content: `${ASSISTANT_INSTRUCTIONS}\n\nReply with JSON matching this schema:\n${JSON.stringify(
        ANSWER_FORMAT
      )}\n\nDashboard data (the person's current view):\n${JSON.stringify(request.context)}`,
    },
    ...request.history.map(turn => ({ role: turn.role, content: turn.text })),
    { role: 'user', content: request.question },
  ];
}

/** Characters per token, low on purpose so the estimate errs towards "too much" */
const CHARS_PER_TOKEN = 3;

/** A rough, high token count, to refuse a view that would not fit rather than have part of it dropped */
export function estimateTokens(messages: ChatMessage[]): number {
  return Math.ceil(messages.reduce((n, m) => n + m.content.length, 0) / CHARS_PER_TOKEN);
}
