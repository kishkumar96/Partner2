/**
 * What the AI helper (TC13) may answer from, and the check on what it says.
 *
 * The browser sends the figures the person is looking at: the view, its event and advisory, the totals and
 * one row per area, money already in the currency and prices shown. The helper answers only from these, and
 * writes no numbers itself: every figure in its answer is filled in here from these figures.
 *
 * These figures come from the browser: they show the answer matches what was sent, not that the person may
 * see it. Who may ask about what is decided by the server (the route's sign-in checks, and TC05's roles).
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

/** One figure the answer uses, by where it is in the data; the server reads or computes the value */
const FigureRefSchema = z.object({
  /** Referred to in the answer as [[id]] */
  id: z.number().int().min(1).max(50),
  /**
   * value: one figure as given; share: `row`'s figure as a percentage of `of` (e.g. an area of the total);
   * sum: the figure added up over `rows`
   */
  kind: z.enum(['value', 'share', 'sum']),
  table: z.enum(['totals', 'areas', 'sectors']),
  /** The area or sector name as given; null for the totals */
  row: z.string().nullable(),
  /** The figure's name exactly as given */
  field: z.string(),
  /** share only: the figure it is a share of (often the same field in the totals) */
  of: z
    .object({
      table: z.enum(['totals', 'areas', 'sectors']),
      row: z.string().nullable(),
      field: z.string(),
    })
    .nullable(),
  /** sum only: the rows to add, all in `table` */
  rows: z.array(z.string()).nullable(),
});
export type FigureRef = z.infer<typeof FigureRefSchema>;

/**
 * What the model must return. It writes no numbers itself: every figure in the answer is a placeholder,
 * [[1]], [[2]], ..., that the server fills in from the data (see renderAnswer). So a figure can only be one
 * that is in the data, and a share or a sum is worked out here, not by the model.
 */
export const AssistantAnswerSchema = z.object({
  answer: z.string().max(4000),
  figures: z.array(FigureRefSchema).max(50),
  /** True when the figures on screen cannot answer the question */
  unanswerable: z.boolean(),
});
export type AssistantAnswer = z.infer<typeof AssistantAnswerSchema>;

export interface CheckedFigure {
  id: number;
  kind: FigureRef['kind'];
  /** Where it came from, in words, e.g. "Shefa · People exposed" or "Shefa as a share of the total" */
  source: string;
  /** As shown in the answer; null when it could not be found */
  shown: string | null;
}

export interface CheckedAnswer {
  /** The answer with every placeholder replaced by its figure from the data */
  answer: string;
  figures: CheckedFigure[];
  unanswerable: boolean;
  /** Plain-language warnings to show with the answer; empty when everything checked out */
  warnings: string[];
  /** Problems the model could fix if asked again (used for one retry); not shown */
  problems: string[];
}

const PLACEHOLDER = /\[\[(\d{1,2})\]\]/g;

const norm = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();

function rowsOf(context: AssistantContext, table: FigureRef['table']) {
  return table === 'areas' ? context.areas : context.sectors;
}

function read(
  context: AssistantContext,
  table: FigureRef['table'],
  row: string | null,
  field: string
): number | string | null | undefined {
  if (table === 'totals') return context.totals[field];
  return rowsOf(context, table).find(r => norm(r.name) === norm(row))?.figures[field];
}

/** "12,345", "1.31 million"; strings as given */
export function formatFigure(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9)
    return `${(value / 1e9).toLocaleString('en-US', { maximumFractionDigits: 2 })} billion`;
  if (abs >= 1e6)
    return `${(value / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })} million`;
  return value.toLocaleString('en-US', { maximumFractionDigits: abs < 10 ? 1 : 0 });
}

function resolve(
  ref: FigureRef,
  context: AssistantContext
): { shown: string; source: string } | string {
  const where = `${ref.row ? `${ref.row} · ` : ''}${ref.field}`;
  if (ref.kind === 'value') {
    const value = read(context, ref.table, ref.row, ref.field);
    if (value === undefined || value === null) return `no figure "${where}" in the ${ref.table}`;
    return { shown: typeof value === 'number' ? formatFigure(value) : value, source: where };
  }
  if (ref.kind === 'share') {
    if (!ref.of) return `share [[${ref.id}]] does not say what it is a share of`;
    const part = read(context, ref.table, ref.row, ref.field);
    const whole = read(context, ref.of.table, ref.of.row, ref.of.field);
    if (typeof part !== 'number') return `no number "${where}" in the ${ref.table}`;
    if (typeof whole !== 'number' || whole === 0)
      return `no total to take a share of for [[${ref.id}]]`;
    const percent = (part / whole) * 100;
    return {
      shown: `${percent.toLocaleString('en-US', { maximumFractionDigits: percent < 10 ? 1 : 0 })}%`,
      source: `${where}, as a share of ${ref.of.row ? `${ref.of.row} · ` : ''}${ref.of.field}`,
    };
  }
  // sum
  const rows = ref.rows ?? [];
  if (rows.length === 0 || ref.table === 'totals') return `sum [[${ref.id}]] names no rows to add`;
  let total = 0;
  for (const row of rows) {
    const value = read(context, ref.table, row, ref.field);
    if (typeof value !== 'number')
      return `no number "${row} · ${ref.field}" to add for [[${ref.id}]]`;
    total += value;
  }
  return { shown: formatFigure(total), source: `${ref.field}, added up over ${rows.join(', ')}` };
}

/** The sentence around a position in a text */
function sentenceAt(text: string, index: number): string {
  const start = Math.max(text.lastIndexOf('.', index - 1), text.lastIndexOf('\n', index - 1)) + 1;
  const rest = text.slice(index).search(/[.\n]/);
  return text.slice(start, rest < 0 ? text.length : index + rest);
}

const numberTokens = (text: string) =>
  [...text.matchAll(/\d[\d,.:]*%?/g)].map(match => match[0].replace(/[.,:]+$/, ''));

/** Numbers written in a text outside placeholders, which the model was told not to write */
function strayNumbers(text: string, context: AssistantContext): string[] {
  // Numbers that are part of the given names and labels (an event "TC Lola 2023", a time "11:00") are fine,
  // as whole numbers: a "9" is not allowed just because "2019" appears somewhere
  const allowed = new Set(
    numberTokens(
      [context.eventName, context.advisory, context.status, context.currency, ...context.notes]
        .concat(
          context.areas.map(a => a.name),
          context.sectors.map(s => s.name)
        )
        .concat(Object.keys(context.totals))
        .join(' ')
    )
  );
  return numberTokens(text.replace(PLACEHOLDER, ' ')).filter(number => !allowed.has(number));
}

/**
 * Fills the answer's placeholders from the data, and says what could not be trusted: a placeholder with no
 * figure behind it, a figure for one area in a sentence that does not name that area, or a number the
 * model wrote itself.
 */
export function renderAnswer(answer: AssistantAnswer, context: AssistantContext): CheckedAnswer {
  const problems: string[] = [];
  const figures: CheckedFigure[] = [];
  const byId = new Map<number, CheckedFigure>();
  for (const ref of answer.figures) {
    const resolved = resolve(ref, context);
    const figure: CheckedFigure =
      typeof resolved === 'string'
        ? {
            id: ref.id,
            kind: ref.kind,
            source: `${ref.row ? `${ref.row} · ` : ''}${ref.field}`,
            shown: null,
          }
        : { id: ref.id, kind: ref.kind, ...resolved };
    if (typeof resolved === 'string') problems.push(resolved);
    figures.push(figure);
    byId.set(ref.id, figure);
  }

  for (const match of answer.answer.matchAll(PLACEHOLDER)) {
    const id = Number(match[1]);
    const ref = answer.figures.find(f => f.id === id);
    if (!ref) {
      problems.push(`[[${id}]] is used but not listed in figures`);
      continue;
    }
    // A figure of one area must sit in a sentence that names that area (sums name several)
    if (ref.row && ref.kind !== 'sum' && ref.table !== 'totals') {
      if (!norm(sentenceAt(answer.answer, match.index!)).includes(norm(ref.row))) {
        problems.push(
          `[[${id}]] is ${ref.row}'s figure, in a sentence that does not name ${ref.row}`
        );
      }
    }
  }

  const stray = strayNumbers(answer.answer, context);
  if (stray.length > 0) problems.push(`numbers written without a placeholder: ${stray.join(', ')}`);

  const text = answer.answer.replace(PLACEHOLDER, (_, id: string) => {
    const shown = byId.get(Number(id))?.shown;
    return shown ?? '[figure not found]';
  });

  const warnings: string[] = [];
  if (problems.length > 0) {
    warnings.push(
      'Part of this answer could not be checked against the figures on screen. Check it before using it: ' +
        problems.join('; ') +
        '.'
    );
  }
  return { answer: text, figures, unanswerable: answer.unanswerable, warnings, problems };
}
