/**
 * Map Controls change how the map looks, not the figures, so they no longer carry the advisory picker:
 * Forecast setup owns it (ForecastSetupPanel.test.tsx), with the header dropdown and the timeline slider.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import MapPanel from '../MapPanel';

describe('MapPanel', () => {
  it('does not render a forecast advisory picker', () => {
    render(<MapPanel />);
    expect(screen.queryByTestId('forecast-advisory-section')).toBeNull();
    expect(screen.queryByText('Forecast advisory')).toBeNull();
  });
});
