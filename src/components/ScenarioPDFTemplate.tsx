'use client';

import { forwardRef } from 'react';
import type { ScenarioReport, ScenarioReportTable } from '@/utils/scenarioReport';
import type { LegendItem } from '@/utils/mapExport';

/**
 * The PDF report of a flood scenario: a map page, then its loss tables. The root's direct children
 * are the pages, which the export renders one by one. Colours are plain hex: html2canvas cannot read
 * the app's own.
 */

const NAVY = '#0b3a66';
const INK = '#0f172a';
const MUTED = '#475569';
/** Table rows that fit on one page; a table's heading and notes cost a few of them */
const ROWS_PER_PAGE = 30;
const TABLE_OVERHEAD = 5;

const PAGE: React.CSSProperties = {
  width: '210mm',
  height: '297mm',
  boxSizing: 'border-box',
  padding: '12mm',
  background: '#ffffff',
  color: INK,
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontSize: '9pt',
  overflow: 'hidden',
  display: 'flex',
  flexDirection: 'column',
};

const CELL: React.CSSProperties = { padding: '0.4mm 2mm 2mm', borderBottom: '0.2mm solid #e2e8f0' };
const NUMBER: React.CSSProperties = { ...CELL, textAlign: 'right', whiteSpace: 'nowrap' };

interface Section {
  table: ScenarioReportTable;
  rows: ScenarioReportTable['rows'];
  continued: boolean;
  last: boolean;
}

/** Tables share a page when they fit; a long one runs on, repeating its headings */
export function pagesOf(tables: ScenarioReportTable[]): Section[][] {
  const pages: Section[][] = [];
  let room = 0;
  for (const table of tables) {
    let from = 0;
    do {
      const rest = table.rows.length - from;
      // start a new page rather than split a table that would fit on one
      if (room < TABLE_OVERHEAD + Math.min(rest, ROWS_PER_PAGE - TABLE_OVERHEAD)) {
        pages.push([]);
        room = ROWS_PER_PAGE;
      }
      const take = Math.min(rest, room - TABLE_OVERHEAD);
      pages[pages.length - 1].push({
        table,
        rows: table.rows.slice(from, from + take),
        continued: from > 0,
        last: from + take >= table.rows.length,
      });
      from += take;
      room -= take + TABLE_OVERHEAD;
    } while (from < table.rows.length);
  }
  return pages;
}

function Footer({ credits, page, of }: { credits: string; page: number; of: number }) {
  return (
    <div style={{ marginTop: 'auto', color: MUTED, fontSize: '7.5pt', paddingTop: '2mm' }}>
      <div>{credits}</div>
      <div style={{ textAlign: 'right' }}>
        Page {page} of {of}
      </div>
    </div>
  );
}

interface ScenarioPDFTemplateProps {
  report: ScenarioReport;
  mapImageUrl?: string;
  /** Why the map has no flood depths */
  mapNote?: string;
  legend: LegendItem[];
  credits: string;
}

const ScenarioPDFTemplate = forwardRef<HTMLDivElement, ScenarioPDFTemplateProps>(
  ({ report, mapImageUrl, mapNote, legend, credits }, ref) => {
    const pages = pagesOf(report.tables);
    return (
      <div ref={ref}>
        <div style={PAGE}>
          <div style={{ borderBottom: `1mm solid ${NAVY}`, paddingBottom: '3mm' }}>
            <div style={{ fontSize: '17pt', fontWeight: 700, color: NAVY }}>
              {report.countryName}: {report.title}
            </div>
            <div style={{ fontSize: '11pt', marginTop: '1mm' }}>{report.scenario}</div>
            <div style={{ color: MUTED, marginTop: '1mm' }}>Generated {report.generated}</div>
          </div>

          <div style={{ marginTop: '3mm' }}>
            {report.details.map(detail => (
              <div key={detail.label}>
                <span style={{ color: MUTED }}>{detail.label}: </span>
                {detail.value}
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', gap: '4mm', marginTop: '5mm' }}>
            {report.figures.map(figure => (
              <div
                key={figure.label}
                style={{ flex: 1, background: '#eef4fb', padding: '3mm 4mm' }}
              >
                <div style={{ fontSize: '18pt', fontWeight: 700 }}>{figure.value}</div>
                <div style={{ color: MUTED }}>{figure.label}</div>
              </div>
            ))}
          </div>
          {report.noFigures && <div style={{ marginTop: '2mm' }}>{report.noFigures}</div>}

          {mapImageUrl && (
            <div style={{ marginTop: '5mm', textAlign: 'center' }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a captured canvas */}
              <img
                src={mapImageUrl}
                alt="Map of modelled flood depth"
                style={{ maxWidth: '100%', maxHeight: '125mm' }}
              />
            </div>
          )}
          {mapNote && <div style={{ marginTop: '2mm' }}>{mapNote}</div>}
          {mapImageUrl && legend.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3mm', marginTop: '2mm' }}>
              <span style={{ fontWeight: 600 }}>Flood depth (no colour: none modelled):</span>
              {legend.map(item => (
                <span key={item.label} style={{ display: 'inline-flex', gap: '1mm' }}>
                  <span style={{ width: '3.5mm', height: '3.5mm', background: item.color }} />
                  {item.label}
                </span>
              ))}
            </div>
          )}

          <ul style={{ marginTop: '4mm', paddingLeft: '4mm', listStyle: 'disc', color: MUTED }}>
            {report.notes.map(note => (
              <li key={note}>{note}</li>
            ))}
          </ul>
          <Footer credits={credits} page={1} of={pages.length + 1} />
        </div>

        {pages.map((sections, index) => (
          <div key={index} style={PAGE}>
            <div style={{ color: MUTED }}>
              {report.countryName} · {report.title} · {report.scenario}
            </div>
            {sections.map(({ table, rows, continued, last }) => (
              <div key={table.title}>
                <div
                  style={{ fontSize: '13pt', fontWeight: 700, color: NAVY, margin: '4mm 0 2mm' }}
                >
                  {table.title}
                  {continued ? ' (continued)' : ''}
                </div>
                {rows.length > 0 ? (
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ color: MUTED }}>
                        <th style={{ ...CELL, textAlign: 'left' }}>{table.nameHeading}</th>
                        <th style={NUMBER}>Modelled damage</th>
                        <th style={NUMBER}>{table.shareHeading}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(row => (
                        <tr key={row.name}>
                          <td style={CELL}>{row.name}</td>
                          <td style={NUMBER}>{row.loss}</td>
                          <td style={NUMBER}>{row.share}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div>No rows with a loss above zero.</div>
                )}
                {last &&
                  table.notes.map(note => (
                    <div key={note} style={{ marginTop: '2mm' }}>
                      {note}
                    </div>
                  ))}
              </div>
            ))}
            <Footer credits={credits} page={index + 2} of={pages.length + 1} />
          </div>
        ))}
      </div>
    );
  }
);
ScenarioPDFTemplate.displayName = 'ScenarioPDFTemplate';

export default ScenarioPDFTemplate;
