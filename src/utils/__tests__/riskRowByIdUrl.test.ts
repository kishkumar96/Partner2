import { riskRowByIdUrl } from '../realDataLoader';

describe('risk rows read by id', () => {
  it('ask the server to leave out the large overlay geometry', () => {
    expect(riskRowByIdUrl('https://api.example/partner_api/v1/risk_information/', 1)).toBe(
      'https://api.example/partner_api/v1/risk_information/1/?defer_geometry=true'
    );
  });

  it('keep the on-demand read of one overlay row a plain read of the row, in full', async () => {
    // fetchPartnerRiskInformationGeometry builds `${...risk_information}${rowId}/`: no defer parameter
    const src = await import('fs').then(fs =>
      fs.readFileSync(require.resolve('../realDataLoader'), 'utf8')
    );
    expect(src).toContain('const url = `${mapping.endpoints.resource.risk_information}${rowId}/`;');
  });
});
