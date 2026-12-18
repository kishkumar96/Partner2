import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { WIND_CATEGORIES, windRange } from '@/utils/windScale';

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'Pacific Disaster Impact & Exposure';

export const metadata = { title: 'Methodology' };

/**
 * How the dashboard's figures are made. It names no event, date or count on purpose: those come from the
 * shared API and change with every run, so a figure written here goes stale (the page used to date TC Lola
 * to February 2024 and count 62,000 buildings while the dashboard showed October 2023 and 148,660).
 */
export default function MethodologyPage() {
  const section = 'space-y-2 text-slate-300';
  const heading = 'text-xl font-semibold text-white';
  return (
    <main className="min-h-screen bg-slate-950 text-slate-200">
      <div className="mx-auto max-w-3xl space-y-8 px-4 py-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-sky-300 hover:text-sky-200"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to the dashboard
        </Link>

        <header className="space-y-2">
          <h1 className="text-3xl font-bold text-white">How the figures are made</h1>
          <p className="text-slate-400">
            {APP_NAME} shows modelled results for Pacific island countries. Each event&apos;s
            figures, dates and sources are shown with the event on the dashboard; this page explains
            what kind of figure each view shows and what it cannot tell you.
          </p>
        </header>

        <section className={section}>
          <h2 className={heading}>Forecast: exposure before a cyclone arrives</h2>
          <p>
            When a tropical cyclone advisory is issued, the Rapid Exposure Forecast (REF) runs
            RiskScape over the official forecast track. It counts the people, buildings, roads and
            facilities that lie under forecast winds of gale force or stronger. These are{' '}
            <strong>exposure</strong> counts, not damage: being under a wind band does not mean
            being damaged.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {Object.values(WIND_CATEGORIES).map(category => (
              <li key={category.kind}>
                {category.name} winds: {windRange(category.kind)}
              </li>
            ))}
            <li>
              &ldquo;Possible&rdquo; bands lie within the forecast track&apos;s uncertainty: the
              winds are less certain to arrive there, not weaker.
            </li>
            <li>
              Each advisory is a separate run. The issue time shown is the advisory&apos;s; an older
              advisory is marked as such, and priorities are marked advisory is marked as such, and
              priorities are shown as unverified when its age isquot;may be out of dateadvisory is
              marked as such, and priorities are shown as unverified when its age isquot; when its
              age is unknown or past the limit.
            </li>
            <li>
              An area is labelled by the strongest wind reaching any part of it where its sub-areas
              are known (Vanuatu&apos;s provinces, from their area councils); elsewhere by the band
              most of its assets fall in, as REF reports it.
            </li>
          </ul>
        </section>

        <section className={section}>
          <h2 className={heading}>Post-disaster assessment: modelled damage</h2>
          <p>
            After an event, the post-disaster model (PDIE) runs RiskScape with the storm's modelled
            wind and flood hazard and vulnerability functions for buildings and roads. It estimates
            damage and direct economic loss. These are{' '}
            <strong>model estimates, not field observations</strong>: use them to decide where to
            look first, and confirm them on the ground.
          </p>
        </section>

        <section className={section}>
          <h2 className={heading}>Scenarios and historical events</h2>
          <p>
            Planning scenarios and reconstructed past events show modelled hazard (for example,
            flood depth) and the losses RiskScape estimates for them. They are hypothetical or
            reconstructed, not a forecast.
          </p>
        </section>

        <section className={section}>
          <h2 className={heading}>What the figures cannot tell you</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>They are deterministic: one estimate per run, with no range of uncertainty.</li>
            <li>
              They are only as complete as the exposure data: buildings, facilities or roads missing
              from it are missing from every figure.
            </li>
            <li>
              Assets outside every area boundary (for example on a coast the boundary misses) are
              counted in the national totals and shown on their own row, not in any area.
            </li>
            <li>Where a figure is unavailable the dashboard shows a dash, not a zero.</li>
          </ul>
        </section>

        <section className={section}>
          <h2 className={heading}>Sources</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Results: the Pacific partner API, one model run per advisory or assessment; each
              file&apos;s source is named where it is shown.
            </li>
            <li>
              Model:{' '}
              <a
                href="https://www.riskscape.org.nz/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-300 hover:underline"
              >
                RiskScape
              </a>
              .
            </li>
          </ul>
        </section>
      </div>
    </main>
  );
}
