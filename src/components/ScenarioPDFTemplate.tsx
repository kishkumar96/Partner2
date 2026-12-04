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
/** Table rows that fit on one page under its headings */
const ROWS_PER_PAGE = 32;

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
};

const CELL: React.CSSProperties = { padding: '0.4mm 2mm 2mm', borderBottom: '0.2mm solid #e2e8f0' };
const NUMBER: React.CSSProperties = { ...CELL, textAlign: 'right', whiteSpace: 'nowrap' };

function pagesOf(tables: ScenarioReportTable[]) {
  return tables.flatMap(table =>
    Array.from({ length: Math.ceil(table.rows.length / ROWS_PER_PAGE) }, (_, page) => ({
      table,
      rows: table.rows.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE),
      continued: page > 0,
      last: (page + 1) * ROWS_PER_PAGE >= table.rows.length,
    }))
  );
}

interface ScenarioPDFTemplateProps {
  report: ScenarioReport;
  mapImageUrl?: string;
  legend: LegendItem[];
  credits: string;
}

const ScenarioPDFTemplate = forwardRef<HTMLDivElement, ScenarioPDFTemplateProps>(
  ({ report, mapImageUrl, legend, credits }, ref) => (
    <div ref={ref}>
      <div style={PAGE}>
        <div style={{ borderBottom: `1mm solid ${NAVY}`, paddingBottom: '3mm' }}>
          <div style={{ fontSize: '17pt', fontWeight: 700, color: NAVY }}>
            {report.countryName}: {report.title}
          </div>
          <div style={{ fontSize: '11pt', marginTop: '1mm' }}>{report.scenario}</div>
          <div style={{ color: MUTED, marginTop: '1mm' }}>Generated {report.generated}</div>
        </div>

        <div style={{ display: 'flex', gap: '4mm', marginTop: '5mm' }}>
          {report.figures.map(figure => (
            <div key={figure.label} style={{ flex: 1, background: '#eef4fb', padding: '3mm 4mm' }}>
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
              style={{ maxWidth: '100%', maxHeight: '150mm' }}
            />
          </div>
        )}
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
        <div style={{ color: MUTED, fontSize: '7.5pt', marginTop: '2mm' }}>{credits}</div>
      </div>

      {pagesOf(report.tables).map(({ table, rows, continued, last }) => (
        <div key={`${table.title}-${rows[0].name}`} style={PAGE}>
          <div style={{ color: MUTED }}>
            {report.countryName} · {report.scenario}
          </div>
          <div style={{ fontSize: '13pt', fontWeight: 700, color: NAVY, margin: '3mm 0' }}>
            {table.title}
            {continued ? ' (continued)' : ''}
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: MUTED }}>
                <th style={{ ...CELL, textAlign: 'left' }}>{table.nameHeading}</th>
                <th style={NUMBER}>Loss</th>
                <th style={NUMBER}>{table.shareHeading}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.name}-${index}`}>
                  <td style={CELL}>{row.name}</td>
                  <td style={NUMBER}>{row.loss}</td>
                  <td style={NUMBER}>{row.share}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {last && table.note && <div style={{ marginTop: '3mm' }}>{table.note}</div>}
        </div>
      ))}
    </div>
  )
);
ScenarioPDFTemplate.displayName = 'ScenarioPDFTemplate';

export default ScenarioPDFTemplate;
