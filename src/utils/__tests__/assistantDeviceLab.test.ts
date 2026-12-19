import {
  LAB_MODELS,
  labModelId,
  scoreReply,
  summarise,
  type QuestionResult,
} from '../assistantDeviceLab';
import type { AssistantContext } from '../assistantContext';

const context: AssistantContext = {
  country: 'Vanuatu',
  view: 'assessment',
  eventName: null,
  advisory: null,
  status: null,
  currency: '',
  areaWord: 'Provinces',
  totals: { 'People exposed': 10000 },
  areas: [{ name: 'Shefa', figures: { 'People exposed': 1000 } }],
  sectors: [],
  notes: [],
};

/** TC13: the device test scores answers exactly as the server checks them */
describe('AI helper device test', () => {
  it('offers the f32 build where the GPU has no 16-bit shaders', () => {
    expect(labModelId(LAB_MODELS[1], true)).toBe('Qwen2.5-1.5B-Instruct-q4f16_1-MLC');
    expect(labModelId(LAB_MODELS[1], false)).toBe('Qwen2.5-1.5B-Instruct-q4f32_1-MLC');
  });

  it('scores a reply by its form, then by the figure check', () => {
    expect(scoreReply('not json', context)).toMatchObject({ validForm: false, flagged: true });
    expect(scoreReply('{"answer": "x"}', context)).toMatchObject({ validForm: false });
    const good = JSON.stringify({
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
    });
    expect(scoreReply(good, context)).toEqual({
      validForm: true,
      flagged: false,
      problems: [],
      answer: 'Shefa has 1,000 people exposed.',
    });
    const typed = JSON.stringify({ answer: 'Shefa has 9,000.', figures: [], unanswerable: false });
    expect(scoreReply(typed, context)).toMatchObject({ validForm: true, flagged: true });
  });

  it('summarises with medians, counting errors apart', () => {
    const result = (
      seconds: number,
      flagged: boolean,
      error: string | null = null
    ): QuestionResult => ({
      question: 'q',
      seconds,
      timeToFirstTokenS: null,
      decodeTokensPerS: seconds * 10,
      validForm: !error,
      flagged,
      problems: [],
      answer: null,
      mapFps: 30,
      rawPreview: null,
      finishReason: null,
      error,
    });
    expect(
      summarise([result(2, false), result(4, true), result(6, false), result(0, true, 'lost')])
    ).toEqual({
      answered: 3,
      errors: 1,
      validForm: 3,
      clean: 2,
      medianSeconds: 4,
      medianDecodeTokensPerS: 40,
      medianMapFps: 30,
    });
  });
});
