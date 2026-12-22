import { render, screen, fireEvent } from '@testing-library/react';
import MapPanel from '../MapPanel';

const renderPanel = (hideLossExtrusion: boolean) =>
  render(
    <MapPanel
      on3DViewToggle={() => {}}
      onExtrusionModeChange={() => {}}
      hideLossExtrusion={hideLossExtrusion}
    />
  );

const openView3D = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Show advanced map controls' }));
  const toggle = screen.getByRole('button', { name: /3D View/ });
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
};

describe('MapPanel 3D extrusion sources', () => {
  it('offers Damage after an event', () => {
    renderPanel(false);
    openView3D();
    expect(screen.getByRole('button', { name: 'Damage' })).toBeInTheDocument();
  });

  it('leaves Damage out of a forecast, which shows exposure', () => {
    renderPanel(true);
    openView3D();
    expect(screen.queryByRole('button', { name: 'Damage' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Wind' })).toBeInTheDocument();
  });
});
