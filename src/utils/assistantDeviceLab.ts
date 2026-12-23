/**
 * The device test for the AI helper (TC13): can the model run on a country staff laptop's own GPU, in the
 * browser, with the map open? These are its pure parts (which model to offer, how each answer is scored, the
 * summary); src/components/AssistantDeviceLab.tsx runs them.
 */
import {
  AssistantAnswerSchema,
  renderAnswer,
  type AssistantContext,
} from '@/utils/assistantContext';

/** Models to try, smallest first; each has an f16 build (needs the GPU's shader-f16) and an f32 build */
export const LAB_MODELS: ReadonlyArray<{ name: string; f16: string; f32: string }> = [
  {
    name: 'Qwen2.5 0.5B',
    f16: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    f32: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC',
  },
  {
    name: 'Qwen2.5 1.5B',
    f16: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    f32: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
  },
  {
    name: 'Llama 3.2 3B',
    f16: 'Llama-3.2-3B-Instruct-q4f16_1-MLC',
    f32: 'Llama-3.2-3B-Instruct-q4f32_1-MLC',
  },
  {
    name: 'Qwen2.5 3B',
    f16: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
    f32: 'Qwen2.5-3B-Instruct-q4f32_1-MLC',
  },
];

/** The build this GPU can run */
export function labModelId(model: (typeof LAB_MODELS)[number], hasShaderF16: boolean): string {
  return hasShaderF16 ? model.f16 : model.f32;
}

/** Ten real kinds of question, for any view */
export const LAB_QUESTIONS: readonly string[] = [
  'Which areas have the most people exposed?',
  'Explain these figures in plain language.',
  'What share of the total does the largest area have?',
  'How many buildings are affected in total?',
  'Which area has the highest estimated damage or value exposed?',
  'Compare the two largest areas.',
  'What does "No active cyclone" mean here?',
  'Is this a forecast or a damage assessment?',
  'Which areas have nothing exposed?',
  'What is not included in these figures?',
];

export interface DeviceInfo {
  webgpu: boolean;
  secureContext: boolean;
  /** e.g. "intel gen-12lp" or "nvidia ..."; no serial numbers or user details */
  gpu: string | null;
  shaderF16: boolean;
  maxBufferMB: number | null;
  /** navigator.deviceMemory (rounded GB, Chrome/Edge only) */
  deviceMemoryGB: number | null;
  cpuThreads: number | null;
  browser: string;
}

export interface QuestionResult {
  question: string;
  /** Seconds from asking to the full reply */
  seconds: number;
  timeToFirstTokenS: number | null;
  decodeTokensPerS: number | null;
  /** The reply was in the required JSON form */
  validForm: boolean;
  /** The checker flagged the answer (a figure not found, a typed number, an area mismatch) */
  flagged: boolean;
  problems: string[];
  answer: string | null;
  /** Map frames per second while this question was answered */
  mapFps: number | null;
  /** The start of the model's raw reply and why it stopped, to see what went wrong when the form is off */
  rawPreview: string | null;
  finishReason: string | null;
  error: string | null;
}

/** Scores one raw reply the same way the server does: the form, then the figure check */
export function scoreReply(
  raw: string,
  context: AssistantContext
): Pick<QuestionResult, 'validForm' | 'flagged' | 'problems' | 'answer'> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { validForm: false, flagged: true, problems: ['the reply was not JSON'], answer: null };
  }
  const answer = AssistantAnswerSchema.safeParse(parsed);
  if (!answer.success) {
    return {
      validForm: false,
      flagged: true,
      problems: ['the reply was not in the required form'],
      answer: null,
    };
  }
  const checked = renderAnswer(answer.data, context);
  return {
    validForm: true,
    flagged: checked.problems.length > 0,
    problems: checked.problems,
    answer: checked.answer,
  };
}

const median = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export interface LabSummary {
  answered: number;
  errors: number;
  validForm: number;
  clean: number;
  medianSeconds: number | null;
  medianDecodeTokensPerS: number | null;
  medianMapFps: number | null;
}

export function summarise(results: QuestionResult[]): LabSummary {
  const answered = results.filter(r => r.error === null);
  return {
    answered: answered.length,
    errors: results.length - answered.length,
    validForm: answered.filter(r => r.validForm).length,
    clean: answered.filter(r => r.validForm && !r.flagged).length,
    medianSeconds: median(answered.map(r => r.seconds)),
    medianDecodeTokensPerS: median(
      answered.map(r => r.decodeTokensPerS).filter((v): v is number => v !== null)
    ),
    medianMapFps: median(results.map(r => r.mapFps).filter((v): v is number => v !== null)),
  };
}
