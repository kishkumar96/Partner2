'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, MessageCircle, Send, X } from 'lucide-react';
import { prependBasePath } from '@/utils/basePath';
import type { AssistantContext, CheckedAnswer } from '@/utils/assistantContext';

/** Shown only where the server has the helper on as well; the server decides who may use it */
export function assistantUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ASSISTANT_ENABLED === 'true';
}

/** What the route returns: the checked answer, without the internal list of problems */
type ShownAnswer = Omit<CheckedAnswer, 'problems'>;

type Turn =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; result: ShownAnswer }
  | { role: 'error'; text: string };

const EXAMPLES = [
  'Which areas have the most people exposed?',
  'Explain these figures in plain language.',
  'What does "No active cyclone" mean here?',
];

/**
 * The AI helper (TC13): questions about the figures on screen, answered from those figures only. Each answer
 * lists the figures it used, ticked when the server found them in the data, with a warning otherwise.
 */
export default function AssistantPanel({
  countryCode,
  open,
  onClose,
  getContext,
  viewKey,
}: {
  countryCode: string;
  open: boolean;
  onClose: () => void;
  /** The figures on screen at the moment of asking */
  getContext: () => AssistantContext;
  /** Changes when the view changes (another event, mode or country): the conversation starts again */
  viewKey: string;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  // The question in flight and the view it was asked about: a reply for an earlier view is never shown
  const pending = useRef<AbortController | null>(null);
  const currentView = useRef(viewKey);

  useEffect(() => {
    currentView.current = viewKey;
    pending.current?.abort();
    pending.current = null;
    setTurns([]);
    setBusy(false);
  }, [viewKey]);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [turns, busy]);

  if (!open) return null;

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    setQuestion('');
    const history = turns
      .filter((t): t is Exclude<Turn, { role: 'error' }> => t.role !== 'error')
      .slice(-10)
      .map(t => ({ role: t.role, text: t.text }));
    setTurns(current => [...current, { role: 'user', text: q }]);
    setBusy(true);
    const askedAbout = viewKey;
    const controller = new AbortController();
    pending.current = controller;
    const stillCurrent = () =>
      currentView.current === askedAbout &&
      pending.current === controller &&
      !controller.signal.aborted;
    try {
      const response = await fetch(
        prependBasePath(`/api/assistant?country=${encodeURIComponent(countryCode)}`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ context: getContext(), history, question: q }),
          signal: controller.signal,
        }
      );
      const payload = await response.json().catch(() => null);
      if (!stillCurrent()) return;
      if (!response.ok || !payload || typeof payload.answer !== 'string') {
        setTurns(current => [
          ...current,
          { role: 'error', text: payload?.error ?? 'The helper could not answer. Try again.' },
        ]);
      } else {
        setTurns(current => [
          ...current,
          { role: 'assistant', text: payload.answer, result: payload as ShownAnswer },
        ]);
      }
    } catch {
      if (stillCurrent()) {
        setTurns(current => [...current, { role: 'error', text: 'No connection to the helper.' }]);
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  };

  return (
    <aside
      role="dialog"
      aria-label="Ask about these figures"
      data-testid="assistant-panel"
      className="fixed bottom-4 right-4 z-[60] flex h-[min(560px,80vh)] w-[min(420px,calc(100vw-2rem))] flex-col rounded-xl border border-slate-600/70 bg-slate-900/95 text-slate-100 shadow-2xl backdrop-blur"
    >
      <header className="flex items-center justify-between gap-2 border-b border-slate-700/70 px-4 py-2.5">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <MessageCircle className="h-4 w-4 text-sky-300" aria-hidden="true" />
          Ask about these figures
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the helper"
          className="rounded p-1 text-slate-400 hover:bg-slate-700/60 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
        {turns.length === 0 && (
          <div className="space-y-2 text-slate-300">
            <p>Answers come only from the figures on this screen.</p>
            {EXAMPLES.map(example => (
              <button
                key={example}
                type="button"
                onClick={() => void ask(example)}
                className="block w-full rounded-md border border-slate-700/70 px-3 py-2 text-left text-xs hover:bg-slate-800"
              >
                {example}
              </button>
            ))}
          </div>
        )}
        {turns.map((turn, index) =>
          turn.role === 'user' ? (
            <p key={index} className="ml-8 rounded-lg bg-sky-500/15 px-3 py-2 text-sky-50">
              {turn.text}
            </p>
          ) : turn.role === 'error' ? (
            <p
              key={index}
              role="alert"
              className="rounded-lg bg-rose-500/10 px-3 py-2 text-rose-200"
            >
              {turn.text}
            </p>
          ) : (
            <div key={index} className="mr-4 space-y-1.5" data-testid="assistant-answer">
              <p className="whitespace-pre-wrap rounded-lg bg-slate-800/80 px-3 py-2 leading-relaxed">
                {turn.text}
              </p>
              {turn.result.warnings.map(warning => (
                <p
                  key={warning}
                  className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200"
                  data-testid="assistant-warning"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                  {warning}
                </p>
              ))}
              {turn.result.figures.length > 0 && (
                <details className="text-xs text-slate-400">
                  <summary className="cursor-pointer">
                    Figures used ({turn.result.figures.length})
                  </summary>
                  <ul className="mt-1 space-y-0.5">
                    {turn.result.figures.map(figure => (
                      <li key={figure.id} className="flex items-start gap-1.5">
                        {figure.shown !== null ? (
                          <Check
                            className="mt-0.5 h-3 w-3 text-emerald-300"
                            aria-label="taken from the data"
                          />
                        ) : (
                          <AlertTriangle
                            className="mt-0.5 h-3 w-3 text-amber-300"
                            aria-label="not found in the data"
                          />
                        )}
                        <span>
                          {figure.shown ?? 'not found'}: {figure.source}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )
        )}
        {busy && <p className="text-xs text-slate-400">Reading the figures…</p>}
      </div>

      <form
        className="border-t border-slate-700/70 px-3 py-2.5"
        onSubmit={event => {
          event.preventDefault();
          void ask(question);
        }}
      >
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="assistant-question">
            Your question
          </label>
          <input
            id="assistant-question"
            value={question}
            onChange={event => setQuestion(event.target.value)}
            maxLength={1000}
            placeholder="Ask about the figures on screen"
            className="min-w-0 flex-1 rounded-md border border-slate-600/70 bg-slate-800 px-3 py-2 text-sm placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          />
          <button
            type="submit"
            disabled={busy || !question.trim()}
            aria-label="Ask"
            className="rounded-md bg-sky-500 p-2 text-slate-950 disabled:opacity-40"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1.5 text-[11px] text-slate-500">
          AI-generated from the figures on screen. Check before using in a decision.
        </p>
      </form>
    </aside>
  );
}
