/**
 * @jest-environment node
 */
const parse = jest.fn();
jest.mock('@anthropic-ai/sdk', () => {
  class Anthropic {
    beta = { messages: { parse } };
  }
  return { __esModule: true, default: Anthropic };
});
jest.mock('@anthropic-ai/sdk/helpers/beta/zod', () => ({
  betaZodOutputFormat: () => ({ type: 'json_schema' }),
}));

import { ASSISTANT_INSTRUCTIONS, AssistantRefusal, askAssistant } from '../assistant';

const context = {
  country: 'Vanuatu',
  view: 'assessment' as const,
  eventName: 'TC Lola',
  advisory: null,
  status: null,
  currency: 'Values in VUV.',
  areaWord: 'Provinces',
  totals: {},
  areas: [{ name: 'Shefa', figures: { 'People exposed': 8710 } }],
  sectors: [],
  notes: [],
};

describe('askAssistant (TC13)', () => {
  beforeEach(() => parse.mockReset());

  it('sends fixed instructions, then the view as a cached block, and checks the answer', async () => {
    parse.mockResolvedValue({
      stop_reason: 'end_turn',
      parsed_output: {
        answer: 'Shefa: 8,710 people exposed.',
        figures: [{ table: 'areas', row: 'Shefa', field: 'People exposed', value: 8710 }],
        unanswerable: false,
      },
    });
    const result = await askAssistant({
      context,
      history: [
        { role: 'user', text: 'Hi' },
        { role: 'assistant', text: 'Hello' },
      ],
      question: 'Shefa?',
    });
    expect(result.figures[0].verified).toBe(true);
    expect(result.warnings).toEqual([]);

    const request = parse.mock.calls[0][0];
    expect(request.model).toBe('claude-opus-5-5');
    expect(request.fallbacks).toBe('default');
    expect(request.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(request.system[0]).toEqual({ type: 'text', text: ASSISTANT_INSTRUCTIONS });
    expect(request.system[1].cache_control).toEqual({ type: 'ephemeral' });
    expect(request.system[1].text).toContain('"Shefa"');
    expect(request.messages).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'Shefa?' },
    ]);
    // Nothing that changes per request in the instructions, or the cache would never hit
    expect(ASSISTANT_INSTRUCTIONS).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('turns a refusal into AssistantRefusal, and a missing answer into an error', async () => {
    parse.mockResolvedValue({ stop_reason: 'refusal', parsed_output: null });
    await expect(askAssistant({ context, history: [], question: 'x' })).rejects.toBeInstanceOf(
      AssistantRefusal
    );
    parse.mockResolvedValue({ stop_reason: 'max_tokens', parsed_output: null });
    await expect(askAssistant({ context, history: [], question: 'x' })).rejects.toThrow(
      /max_tokens/
    );
  });
});
