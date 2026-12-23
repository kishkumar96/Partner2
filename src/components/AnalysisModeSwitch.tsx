'use client';

import { useT, type MessageKey } from '@/i18n';

export type AnalysisMode = 'forecast' | 'assessment' | 'scenarios' | 'history';

export const ANALYSIS_MODES: Record<
  AnalysisMode,
  {
    label: string;
    question: string;
    status: string;
    active: string;
    /** The model behind the mode, so its abbreviation can be spelled out where it is shown */
    acronym?: string;
    fullName?: string;
  }
> = {
  forecast: {
    label: 'Forecast',
    acronym: 'REF',
    fullName: 'Rapid Exposure Forecast',
    question: 'what may be exposed under the latest advisory?',
    status: 'Forecast exposure',
    active: 'bg-amber-500/20 text-amber-200',
  },
  assessment: {
    // "(modelled)": the figures are a model's estimate of the damage, not damage that was observed
    label: 'Post-disaster (modelled)',
    question: 'After the event: what damage and loss does the model estimate?',
    status: 'Post-event impact',
    active: 'bg-emerald-500/20 text-emerald-200',
  },
  scenarios: {
    label: 'Scenarios',
    question: 'Future risk: what could happen at a given return period and sea-level rise?',
    status: 'Scenario',
    active: 'bg-blue-500/20 text-blue-200',
  },
  history: {
    label: 'Historical Events',
    question: 'Past events: what happened in previous cyclones and swell events?',
    status: 'Historical event',
    active: 'bg-purple-500/20 text-purple-200',
  },
};

/** "REF · Rapid Exposure Forecast: what may be exposed…" for the modes that name a model, else the question */
/** The on-screen name of each mode, translated (TC11) */
const MODE_LABEL_KEY: Record<AnalysisMode, MessageKey> = {
  forecast: 'mode.forecast',
  assessment: 'mode.assessment',
  scenarios: 'mode.scenarios',
  history: 'mode.history',
};

export function modeTooltip(mode: AnalysisMode): string {
  const { acronym, fullName, question } = ANALYSIS_MODES[mode];
  return acronym && fullName ? `${acronym} · ${fullName}: ${question}` : question;
}

const ORDER: AnalysisMode[] = ['forecast', 'assessment', 'scenarios', 'history'];

interface AnalysisModeSwitchProps {
  /** Modes this country has data for; the rest are not offered */
  available: AnalysisMode[];
  /** null while the country's first load has not yet said which mode its event is in: no mode is shown
   * as chosen (it used to show Post-disaster Assessment, then jump to Forecast) */
  active: AnalysisMode | null;
  onChange: (mode: AnalysisMode) => void;
  /** While data loads: shown in place, so the header does not move, but not clickable */
  disabled?: boolean;
}

/**
 * The one first decision: which kind of evidence am I looking at?
 * A segmented control from 1280px, where the header's one row has room for it; a compact
 * dropdown below that.
 */
export default function AnalysisModeSwitch({
  available,
  active,
  onChange,
  disabled = false,
}: AnalysisModeSwitchProps) {
  const t = useT();
  const modes = ORDER.filter(mode => available.includes(mode));
  if (modes.length === 0) return null;

  return (
    <div className="w-full md:w-auto">
      <div
        role="group"
        aria-label="Analysis mode"
        aria-busy={disabled || undefined}
        // Left/Right move between the modes, as tabs do; Home/End go to the first and last
        onKeyDown={event => {
          if (disabled) return;
          const index = active ? modes.indexOf(active) : -1;
          const next =
            event.key === 'ArrowRight'
              ? modes[(index + 1) % modes.length]
              : event.key === 'ArrowLeft'
                ? modes[(index - 1 + modes.length) % modes.length]
                : event.key === 'Home'
                  ? modes[0]
                  : event.key === 'End'
                    ? modes[modes.length - 1]
                    : null;
          if (!next) return;
          event.preventDefault();
          onChange(next);
          const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button');
          buttons[modes.indexOf(next)]?.focus();
        }}
        className="hidden max-w-full flex-wrap gap-1 rounded-lg border border-slate-600/60 bg-slate-900/50 p-1 xl:inline-flex"
      >
        {modes.map(mode => {
          const { acronym, fullName } = ANALYSIS_MODES[mode];
          const label = t(MODE_LABEL_KEY[mode]);
          const named = acronym && fullName ? `${fullName} (${acronym})` : null;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={active === mode}
              aria-label={named ?? undefined}
              title={modeTooltip(mode)}
              disabled={disabled}
              onClick={() => active !== mode && onChange(mode)}
              className={`shrink-0 disabled:cursor-wait disabled:opacity-60 rounded-md border px-3.5 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${
                active === mode
                  ? `${ANALYSIS_MODES[mode].active} border-current/25`
                  : 'border-transparent text-slate-300 hover:bg-slate-700/50 hover:text-white'
              }`}
            >
              {named ? (
                <>
                  {/* The full name needs the width: the tabs share the header's top line with the
                      title and buttons, which only leaves room for it from 1920px. Below that it is
                      the label and the abbreviation; the aria-label carries the full name either way. */}
                  <span aria-hidden="true" className="hidden min-[1920px]:inline">
                    {named}
                  </span>
                  <span aria-hidden="true" className="min-[1920px]:hidden">
                    {label} ({acronym})
                  </span>
                </>
              ) : (
                label
              )}
            </button>
          );
        })}
      </div>
      <label className="xl:hidden">
        <span className="sr-only">Analysis mode</span>
        <select
          value={active ?? ''}
          disabled={disabled}
          onChange={event => onChange(event.target.value as AnalysisMode)}
          className="w-full rounded-lg border border-slate-600/60 bg-slate-900/70 px-2.5 py-1.5 text-xs font-semibold text-slate-100"
        >
          {active === null && (
            <option value="" disabled>
              Loading…
            </option>
          )}
          {modes.map(mode => (
            // The name only: the dropdown is as wide as its longest option, and it shares the
            // header's one row; the event line beside it says what is shown
            <option key={mode} value={mode} title={modeTooltip(mode)}>
              {t(MODE_LABEL_KEY[mode])}
              {ANALYSIS_MODES[mode].acronym ? ` (${ANALYSIS_MODES[mode].acronym})` : ''}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
