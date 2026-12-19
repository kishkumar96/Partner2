/**
 * What the AI helper (TC13) may answer from, and the check on what it says.
 *
 * The browser sends the figures the person is looking at: the view, its event and advisory, the totals and
 * one row per area, money already in the currency and prices shown. The helper answers only from these, so
 * it can only say what this person can already see (their login decides that), and every figure it uses is
 * named in its reply and checked here against the data before the answer is shown.
 */
import { z } from 'zod';

const figureValue = z.union([z.number().finite(), z.string().max(200), z.null()]);
const figures = z.record(z.string().min(1).max(80), figureValue);

export const AssistantContextSchema = z.object({
  country: z.string().min(1).max(80),
  /** forecast (exposure under an advisory), assessment (modelled damage), scenario, history */
  view: z.enum(['forecast', 'assessment', 'scenario', 'history']),
  eventName: z.string().max(200).nullable(),
  /** e.g. "issued 5 Dec 11:00 UTC+11 by RSMC Nadi, 13 days ago" */
  advisory: z.string().max(300).nullable(),
  /** e.g. "No active cyclone" or "No newer advisory received" */
  status: z.string().max(300).nullable(),
  /** The currency line, rate, date and price year, as on the PDF */
  currency: z.string().max(400),
  /** What the area rows are, e.g. "Provinces" */
  areaWord: z.string().max(60),
  totals: figures,
  areas: z.array(z.object({ name: z.string().min(1).max(120), figures })).max(250),
  sectors: z.array(z.object({ name: z.string().min(1).max(120), figures })).max(60),
  /** Caveats the screen shows, e.g. "Exposure is not damage" */
  notes: z.array(z.string().max(400)).max(20),
});
export type AssistantContext = z.infer<typeof AssistantContextSchema>;

export const AssistantTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().min(1).max(4000),
});

export const AssistantRequestSchema = z.object({
  context: AssistantContextSchema,
  /** Earlier turns of this conversation, oldest first */
  history: z.array(AssistantTurnSchema).max(20),
  question: z.string().trim().min(1).max(1000),
});
export type AssistantRequest = z.infer<typeof AssistantRequestSchema>;

/** What the model must return: the answer, and every figure it used with where it came from */
export const AssistantAnswerSchema = z.object({
  answer: z.string(),
  figures: z.array(
    z.object({
      /** The area or sector name as given, or null for the totals */
      row: z.string().nullable(),
      /** Which list the row is in */
      table: z.enum(['totals', 'areas', 'sectors']),
      /** The figure's name exactly as given */
      field: z.string(),
      /** The value exactly as given */
      value: z.union([z.number(), z.string()]),
    })
  ),
  /** True when the figures on screen cannot answer the question */
  unanswerable: z.boolean(),
});
export type AssistantAnswer = z.infer<typeof AssistantAnswerSchema>;

export interface CheckedFigure {
  table: 'totals' | 'areas' | 'sectors';
  row: string | null;
  field: string;
  value: number | string;
  /** Found in the data with this value */
  verified: boolean;
}

export interface CheckedAnswer {
  answer: string;
  figures: CheckedFigure[];
  unanswerable: boolean;
  /** Plain-language warnings to show with the answer; empty when everything checked out */
  warnings: string[];
}

const sameNumber = (a: number, b: number) =>
  a === b || Math.abs(a - b) <= Math.max(Math.abs(b) * 0.005, 0.5);

function lookup(
  context: AssistantContext,
  table: CheckedFigure['table'],
  row: string | null,
  field: string
): number | string | null | undefined {
  if (table === 'totals') return context.totals[field];
  const rows = table === 'areas' ? context.areas : context.sectors;
  const match = rows.find(r => r.name.trim().toLowerCase() === (row ?? '').trim().toLowerCase());
  return match?.figures[field];
}

/** Every number in the context, for checking numbers written in the answer's text */
function contextNumbers(context: AssistantContext): number[] {
  const values: number[] = [context.areas.length, context.sectors.length];
  const add = (record: Record<string, unknown>) => {
    for (const value of Object.values(record)) if (typeof value === 'number') values.push(value);
  };
  add(context.totals);
  context.areas.forEach(area => add(area.figures));
  context.sectors.forEach(sector => add(sector.figures));
  return values;
}

const SCALE: Record<string, number> = {
  k: 1e3,
  m: 1e6,
  b: 1e9,
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
};

/**
 * The numbers written in a text, as values: "12,345" -> 12345, "1.3M" / "1.3 million" -> 1.3e6, "42%" -> 42.
 * Years and times (e.g. 2023, 11:00) and small counts (1-12) are left out: they are dates or ordinary words.
 */
export function numbersInText(
  text: string
): Array<{ raw: string; value: number; percent: boolean }> {
  const out: Array<{ raw: string; value: number; percent: boolean }> = [];
  const pattern = /(\d[\d,]*(?:\.\d+)?)\s?(%|k|m|b|thousand|million|billion)?(?![\d:])/gi;
  for (const match of text.matchAll(pattern)) {
    const before = text.slice(Math.max(0, match.index! - 1), match.index!);
    if (before === ':' || /\d/.test(before)) continue; // a time like 11:00, or the middle of a number
    const base = Number(match[1].replace(/,/g, ''));
    if (!Number.isFinite(base)) continue;
    const unit = (match[2] ?? '').toLowerCase();
    if (!unit && /^(19|20)\d\d$/.test(match[1])) continue; // a year
    if (!unit && base <= 12 && Number.isInteger(base)) continue; // "3 provinces", "5 Dec"
    out.push({
      raw: match[0].trim(),
      value: unit === '%' ? base : base * (SCALE[unit] ?? 1),
      percent: unit === '%',
    });
  }
  return out;
}

/** Whether a number written in prose (possibly rounded to two or three digits) matches a value */
function matchesRounded(written: number, value: number): boolean {
  if (sameNumber(written, value)) return true;
  // "1.3M" for 1,312,000: written to the precision shown
  return Math.abs(written - value) <= Math.abs(value) * 0.05 && written !== 0;
}

/**
 * Checks a model answer against the context it was given. Figures the model names are looked up; numbers in
 * the text that match no figure in the data are reported. Nothing is silently changed: the person sees the
 * answer with the warnings.
 */
export function checkAnswer(answer: AssistantAnswer, context: AssistantContext): CheckedAnswer {
  const checked: CheckedFigure[] = answer.figures.map(figure => {
    const found = lookup(context, figure.table, figure.row, figure.field);
    const verified =
      found !== undefined &&
      found !== null &&
      (typeof found === 'number' && typeof figure.value === 'number'
        ? sameNumber(figure.value, found)
        : String(found).trim() === String(figure.value).trim());
    return { ...figure, verified };
  });

  const warnings: string[] = [];
  const failed = checked.filter(figure => !figure.verified);
  if (failed.length > 0) {
    warnings.push(
      `${failed.length === 1 ? 'One figure' : `${failed.length} figures`} in this answer could not be found in the data on screen: ${failed
        .map(f => `${f.row ? `${f.row} – ` : ''}${f.field}`)
        .join('; ')}. Do not use ${failed.length === 1 ? 'it' : 'them'}.`
    );
  }

  const known = [
    ...checked.filter(f => f.verified && typeof f.value === 'number').map(f => f.value as number),
    ...contextNumbers(context),
  ];
  const unmatched = numbersInText(answer.answer).filter(
    n => !n.percent && !known.some(value => matchesRounded(n.value, value))
  );
  if (unmatched.length > 0) {
    warnings.push(
      `This answer contains ${unmatched.length === 1 ? 'a number' : 'numbers'} not found in the data on screen (${unmatched
        .map(n => n.raw)
        .join(', ')}). Check before using it.`
    );
  }

  return { answer: answer.answer, figures: checked, unanswerable: answer.unanswerable, warnings };
}
