'use client';

import { AlertTriangle, MapPin } from 'lucide-react';
import { formatCurrency, formatNumber } from '@/utils/formatters';
import {
  buildAssessmentHeadline,
  sharePercent,
  type HeadlineArea,
} from '@/utils/assessmentHeadline';

/**
 * The summary's opening: the finding in a sentence, the areas to verify first, and what limits the
 * figures. A senior reader gets the result without reading the charts; the charts stay below for the
 * technical team.
 */
export default function AssessmentHeadline({
  areas,
  sectorRows,
  areaSingular,
  areaPlural,
}: {
  areas: ReadonlyArray<HeadlineArea>;
  sectorRows: ReadonlyArray<{ sector: unknown; loss: unknown }>;
  areaSingular: string;
  areaPlural: string;
}) {
  const headline = buildAssessmentHeadline({
    areas,
    sectorRows,
    areaSingular: areaSingular.toLowerCase(),
    areaPlural: areaPlural.toLowerCase(),
  });
  if (!headline) return null;

  return (
    <section
      aria-label="Assessment at a glance"
      data-testid="assessment-headline"
      className="rounded-xl border border-slate-600/60 bg-slate-800/50 p-3 space-y-3"
    >
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
          At a glance · modelled estimate
        </p>
        <p className="mt-1 text-sm leading-snug text-slate-100">{headline.sentence}</p>
      </div>

      {headline.priorityAreas.length > 0 && (
        <div>
          <p className="text-[11px] font-semibold text-slate-300">
            Priority areas for verification
          </p>
          <ol className="mt-1 space-y-1">
            {headline.priorityAreas.map(area => (
              <li key={area.name} className="flex items-start gap-2 text-xs">
                <MapPin
                  className="w-3 h-3 mt-0.5 flex-shrink-0 text-amber-300"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-slate-200">{area.name}</span>
                  <span className="block text-slate-400">
                    {area.population === null
                      ? 'People affected: no figure'
                      : `${formatNumber(area.population)} ${area.population === 1 ? 'person' : 'people'} affected`}{' '}
                    · {sharePercent(area.share)} of damage
                  </span>
                </span>
                <span className="font-semibold text-red-300 tabular-nums whitespace-nowrap">
                  {formatCurrency(area.loss)}
                </span>
              </li>
            ))}
          </ol>
          {headline.damagedCount > headline.priorityAreas.length && (
            <p className="mt-1 text-[11px] text-slate-400">
              {headline.damagedCount - headline.priorityAreas.length} more with smaller estimates.
            </p>
          )}
        </div>
      )}

      <div className="border-t border-slate-700/60 pt-2">
        <p className="flex items-center gap-1 text-[11px] font-semibold text-amber-200">
          <AlertTriangle className="w-3 h-3" aria-hidden="true" />
          Assessment limitations
        </p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-snug text-slate-300">
          {headline.limitations.map(text => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
