#!/usr/bin/env node
/**
 * Model trial for the AI helper (TC13): asks each candidate Ollama model the same questions about the same
 * figures, through the dashboard's own code (prompt, answer schema, figure check, retry), and scores them.
 *
 *   ASSISTANT_OLLAMA_URL=http://ollama-host:11434 \
 *   node scripts/assistant-trial/run.mjs --models qwen2.5:14b-instruct,llama3.1:8b-instruct-q4_K_M \
 *        [--cases scripts/assistant-trial/cases] [--out assistant-trial-results]
 *
 * A case is a JSON file: { "name": "...", "context": <the figures, as the dashboard sends them>,
 * "questions": ["...", ...] }. Save real ones from a country page with ?assistantLab=1 ("Save the figures on
 * screen"); example.json is made-up data, only to check that the trial runs.
 *
 * Writes <out>/results.json (every answer), <out>/answers.csv (one row per answer, with empty columns for
 * people to score the wording) and prints a summary per model. Nothing is sent anywhere but Ollama.
 */
import { createJiti } from 'jiti';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const jiti = createJiti(import.meta.url, { alias: { '@': path.join(root, 'src') } });

function args() {
  const out = { models: [], cases: path.join(here, 'cases'), out: 'assistant-trial-results' };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--models') out.models = argv[++i].split(',').map(m => m.trim()).filter(Boolean);
    else if (argv[i] === '--cases') out.cases = argv[++i];
    else if (argv[i] === '--out') out.out = argv[++i];
  }
  if (out.models.length === 0) {
    console.error('Usage: node scripts/assistant-trial/run.mjs --models <tag>[,<tag>...] [--cases dir] [--out dir]');
    process.exit(2);
  }
  return out;
}

const median = values => {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const percentile = (values, p) => {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const csvCell = value => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

async function loadCases(dir, AssistantRequestSchema) {
  const files = (await readdir(dir)).filter(f => f.endsWith('.json')).sort();
  const cases = [];
  for (const file of files) {
    const data = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
    for (const question of data.questions ?? []) {
      // The same validation the dashboard's route applies
      const parsed = AssistantRequestSchema.safeParse({ context: data.context, history: [], question });
      if (!parsed.success) throw new Error(`${file}: not a valid case (${parsed.error.issues[0]?.message})`);
    }
    cases.push({ file, name: data.name ?? file, context: data.context, questions: data.questions ?? [] });
  }
  if (cases.length === 0) throw new Error(`No case files in ${dir}`);
  return cases;
}

async function main() {
  const options = args();
  const { AssistantRequestSchema } = await jiti.import(path.join(root, 'src/utils/assistantContext.ts'));
  const assistant = await jiti.import(path.join(root, 'src/lib/assistant.ts'));
  const cases = await loadCases(options.cases, AssistantRequestSchema);
  const total = cases.reduce((n, c) => n + c.questions.length, 0);
  console.log(`${cases.length} case(s), ${total} question(s), ${options.models.length} model(s)`);

  const results = [];
  const summaries = [];
  for (const model of options.models) {
    process.env.ASSISTANT_MODEL = model;
    const health = await assistant.assistantHealth();
    if (!health.ok) {
      console.log(`\n${model}: skipped (${health.detail})`);
      summaries.push({ model, skipped: health.detail });
      continue;
    }
    console.log(`\n${model}`);
    const rows = [];
    for (const c of cases) {
      for (const question of c.questions) {
        const started = performance.now();
        let row;
        try {
          const answer = await assistant.askAssistant({ context: c.context, history: [], question });
          row = {
            answer: answer.answer,
            unanswerable: answer.unanswerable,
            flagged: answer.problems.length > 0,
            problems: answer.problems,
            error: null,
          };
        } catch (error) {
          row = { answer: null, unanswerable: null, flagged: null, problems: [], error: `${error.constructor?.name}: ${error.message}` };
        }
        row = { model, case: c.name, question, seconds: (performance.now() - started) / 1000, ...row };
        rows.push(row);
        results.push(row);
        const mark = row.error ? 'ERROR' : row.flagged ? 'flagged' : 'checked';
        console.log(`  ${row.seconds.toFixed(1).padStart(6)} s  ${mark.padEnd(7)}  ${question}`);
      }
    }
    const answered = rows.filter(r => !r.error);
    const times = answered.map(r => r.seconds);
    summaries.push({
      model,
      questions: rows.length,
      answered: answered.length,
      passedFigureCheck: answered.filter(r => !r.flagged).length,
      flagged: answered.filter(r => r.flagged).length,
      unanswerable: answered.filter(r => r.unanswerable).length,
      errors: rows.length - answered.length,
      medianSeconds: median(times),
      p90Seconds: percentile(times, 90),
    });
  }

  await mkdir(options.out, { recursive: true });
  await writeFile(
    path.join(options.out, 'results.json'),
    JSON.stringify({ at: new Date().toISOString(), ollama: process.env.ASSISTANT_OLLAMA_URL ?? null, summaries, results }, null, 2)
  );
  const header = ['model', 'case', 'question', 'seconds', 'passed_figure_check', 'unanswerable', 'error', 'answer', 'problems', 'score_plain_wording_1to5', 'score_correct_yes_no', 'reviewer_notes'];
  const lines = [header.join(',')].concat(
    results.map(r =>
      [r.model, r.case, r.question, r.seconds.toFixed(1), r.error ? '' : !r.flagged, r.unanswerable ?? '', r.error ?? '', r.answer ?? '', r.problems.join('; '), '', '', '']
        .map(csvCell)
        .join(',')
    )
  );
  await writeFile(path.join(options.out, 'answers.csv'), lines.join('\n') + '\n');

  console.log('\nSummary');
  console.log('model'.padEnd(40), 'answered', 'checked', 'flagged', 'errors', 'median s', 'p90 s');
  for (const s of summaries) {
    if (s.skipped) {
      console.log(s.model.padEnd(40), `skipped: ${s.skipped}`);
      continue;
    }
    console.log(
      s.model.padEnd(40),
      `${s.answered}/${s.questions}`.padStart(8),
      String(s.passedFigureCheck).padStart(7),
      String(s.flagged).padStart(7),
      String(s.errors).padStart(6),
      (s.medianSeconds?.toFixed(1) ?? '–').padStart(8),
      (s.p90Seconds?.toFixed(1) ?? '–').padStart(5)
    );
  }
  console.log(`\nWritten: ${path.join(options.out, 'results.json')} and answers.csv (score the wording there).`);
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
