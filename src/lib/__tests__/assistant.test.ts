/**
 * @jest-environment node
 */
import {
  AssistantBadAnswer,
  AssistantBusy,
  AssistantMisconfigured,
  AssistantTooMuchData,
  AssistantUnavailable,
  ASSISTANT_INSTRUCTIONS,
  askAssistant,
  assistantHealth,
} from '../assistant';

const context = {
  country: 'Vanuatu',
  view: 'assessment' as const,
  eventName: 'TC Lola',
  advisory: null,
  status: null,
  currency: 'Values in VUV.',
  areaWord: 'Provinces',
  totals: { 'People exposed': 10000 },
  areas: [{ name: 'Shefa', figures: { 'People exposed': 8710 } }],
  sectors: [],
  notes: [],
};
const request = { context, history: [], question: 'Shefa?' };
const good = {
  answer: 'Shefa has [[1]] people exposed.',
  figures: [
    {
      id: 1,
      kind: 'value',
      table: 'areas',
      row: 'Shefa',
      field: 'People exposed',
      of: null,
      rows: null,
    },
  ],
  unanswerable: false,
};
const ollamaReply = (content: unknown, extra: Record<string, unknown> = {}) =>
  new Response(
    JSON.stringify({
      message: { content: JSON.stringify(content) },
      done_reason: 'stop',
      ...extra,
    }),
    {
      status: 200,
    }
  );

describe('askAssistant on Ollama (TC13)', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;
  beforeEach(() => {
    process.env.ASSISTANT_MODEL = 'qwen2.5:14b-instruct-q4_K_M';
    process.env.ASSISTANT_OLLAMA_URL = 'http://ollama:11434/';
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = realFetch;
    for (const key of [
      'ASSISTANT_MODEL',
      'ASSISTANT_OLLAMA_URL',
      'ASSISTANT_NUM_CTX',
      'ASSISTANT_MAX_QUEUE',
    ])
      delete process.env[key];
  });

  it('asks Ollama once, locally, deterministically, with the schema, and fills the figures from the data', async () => {
    fetchMock.mockResolvedValue(ollamaReply(good));
    const result = await askAssistant(request);
    expect(result.answer).toBe('Shefa has 8,710 people exposed.');
    expect(result.warnings).toEqual([]);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://ollama:11434/api/chat');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('qwen2.5:14b-instruct-q4_K_M');
    expect(body.stream).toBe(false);
    expect(body.options).toEqual({ temperature: 0, num_ctx: 16384, num_predict: 1024 });
    expect(body.format.type).toBe('object');
    // One system message (WebLLM accepts only one): instructions, schema, then the data
    expect(body.messages[0].content.startsWith(ASSISTANT_INSTRUCTIONS)).toBe(true);
    expect(body.messages[0].content).toContain('"Shefa"');
    expect(body.messages.filter((m: { role: string }) => m.role === 'system')).toHaveLength(1);
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: 'Shefa?' });
  });

  it('asks once more, saying what was wrong, when the answer does not check out', async () => {
    fetchMock
      .mockResolvedValueOnce(
        ollamaReply({ answer: 'Shefa has 9,000.', figures: [], unanswerable: false })
      )
      .mockResolvedValueOnce(ollamaReply(good));
    const result = await askAssistant(request);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).messages.at(-1).content).toMatch(/9,000/);
    expect(result.answer).toBe('Shefa has 8,710 people exposed.');
  });

  it('turns failures into errors the route can explain', async () => {
    fetchMock.mockResolvedValue(new Response('busy', { status: 503 }));
    await expect(askAssistant(request)).rejects.toBeInstanceOf(AssistantBusy);
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(askAssistant(request)).rejects.toBeInstanceOf(AssistantUnavailable);
    fetchMock.mockResolvedValue(ollamaReply({ answer: 'x' }));
    await expect(askAssistant(request)).rejects.toBeInstanceOf(AssistantBadAnswer);
    fetchMock.mockResolvedValue(ollamaReply(good, { done_reason: 'length' }));
    await expect(askAssistant(request)).rejects.toBeInstanceOf(AssistantBadAnswer);
    delete process.env.ASSISTANT_MODEL;
    await expect(askAssistant(request)).rejects.toBeInstanceOf(AssistantMisconfigured);
  });

  it('refuses a view that does not fit, rather than let Ollama drop part of it', async () => {
    process.env.ASSISTANT_NUM_CTX = '2048';
    const big = {
      ...request,
      context: {
        ...context,
        areas: Array.from({ length: 200 }, (_, i) => ({
          name: `Area ${i}`,
          figures: { 'People exposed': i },
        })),
      },
    };
    await expect(askAssistant(big)).rejects.toBeInstanceOf(AssistantTooMuchData);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('turns a question away when the queue is full', async () => {
    process.env.ASSISTANT_MAX_QUEUE = '0';
    let finish!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => (finish = resolve)));
    const first = askAssistant(request);
    await Promise.resolve();
    await expect(askAssistant(request)).rejects.toBeInstanceOf(AssistantBusy);
    finish(ollamaReply(good));
    await expect(first).resolves.toMatchObject({ answer: 'Shefa has 8,710 people exposed.' });
  });

  it('reports whether the model is pulled', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ models: [{ name: 'qwen2.5:14b-instruct-q4_K_M' }] }), {
        status: 200,
      })
    );
    expect(await assistantHealth()).toMatchObject({ ok: true });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ models: [] }), { status: 200 }));
    expect(await assistantHealth()).toMatchObject({
      ok: false,
      detail: expect.stringMatching(/not pulled/),
    });
  });
});
