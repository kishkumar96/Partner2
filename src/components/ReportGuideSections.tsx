import type { ReportGuide } from '@/utils/reportGuide';
/** The reading guide's sections, for a report page (shared by the assessment and the forecast brief) */
export default function GuideSections({ guide, accent }: { guide: ReportGuide; accent: string }) {
  const heading = {
    fontSize: '11pt',
    fontWeight: 'bold' as const,
    color: accent,
    margin: '0 0 2mm',
  };
  return (
    <>
      <h2 style={heading}>What this report is</h2>
      {guide.purpose.map(line => (
        <p key={line} style={{ margin: '0 0 1.5mm' }}>
          {line}
        </p>
      ))}
      <h2 style={{ ...heading, marginTop: '4mm' }}>Not included</h2>
      <ul style={{ margin: '0 0 4mm', paddingLeft: '5mm', listStyle: 'disc' }}>
        {guide.notIncluded.map(line => (
          <li key={line} style={{ marginBottom: '1mm' }}>
            {line}
          </li>
        ))}
      </ul>
      <h2 style={heading}>Glossary</h2>
      <dl style={{ margin: '0 0 4mm' }}>
        {guide.glossary.map(item => (
          <div key={item.term} style={{ display: 'flex', gap: '3mm', marginBottom: '1.2mm' }}>
            <dt style={{ fontWeight: 'bold', flex: '0 0 45mm' }}>{item.term}</dt>
            <dd style={{ margin: 0 }}>{item.meaning}</dd>
          </div>
        ))}
      </dl>
      <h2 style={heading}>Contact</h2>
      <p style={{ margin: 0 }} data-testid="pdf-contact">
        {guide.contact}
      </p>
    </>
  );
}
