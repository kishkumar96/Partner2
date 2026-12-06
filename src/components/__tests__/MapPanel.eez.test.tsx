import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import MapPanel from '../MapPanel';
import type { EezStatus } from '@/utils/pacificEez';

function setup(
  over: Partial<{
    visible: boolean;
    status: EezStatus;
    hasCountryEez: boolean;
    hasForecast: boolean;
    /** Open the Geographic context section, which starts collapsed */
    open: boolean;
  }> = {}
) {
  const { open = true, ...rest } = over;
  const eez = {
    visible: true,
    status: 'ready' as EezStatus,
    hasCountryEez: true,
    onVisibleChange: jest.fn(),
    onRetry: jest.fn(),
    onView: jest.fn(),
    ...rest,
  };
  render(<MapPanel eez={eez} />);
  if (open) fireEvent.click(screen.getByRole('button', { name: /Geographic context/ }));
  return eez;
}

describe('MapPanel Geographic context', () => {
  it('has the switch and the source note, saying the outlines are simplified', () => {
    const eez = setup();
    const toggle = screen.getByRole('checkbox', { name: /Pacific EEZ boundaries/ });
    expect(toggle).toBeChecked();
    expect(screen.getByText(/Simplified outlines for context only/)).toBeInTheDocument();
    expect(screen.getByText(/Marine Regions \(VLIZ\), CC BY 4\.0/)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(eez.onVisibleChange).toHaveBeenCalledWith(false);
  });

  it('is absent when the dashboard does not offer EEZ outlines', () => {
    render(<MapPanel />);
    expect(screen.queryByText('Geographic context')).toBeNull();
  });

  it('asks for the three views, and only offers the country EEZ while outlines are on', () => {
    const eez = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Pacific overview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to country' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show country EEZ' }));
    expect(eez.onView.mock.calls.map(c => c[0])).toEqual(['overview', 'country', 'countryEez']);
  });

  it('offers "Fit forecast" only while a forecast is open, and asks for it', () => {
    setup();
    expect(screen.queryByRole('button', { name: 'Fit forecast' })).toBeNull();
  });

  it('asks the map to frame the forecast when "Fit forecast" is pressed', () => {
    const eez = setup({ hasForecast: true });
    const button = screen.getByRole('button', { name: 'Fit forecast' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(eez.onView).toHaveBeenCalledWith('forecast');
  });

  it('keeps "Fit forecast" available when the EEZ outlines are off', () => {
    setup({ hasForecast: true, visible: false });
    expect(screen.getByRole('button', { name: 'Fit forecast' })).toBeEnabled();
  });

  it('disables "Show country EEZ" when outlines are off, but keeps the other two', () => {
    setup({ visible: false });
    expect(screen.getByRole('button', { name: 'Show country EEZ' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Pacific overview' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Back to country' })).toBeEnabled();
  });

  it('shows a failed load with a retry, and says the rest of the map is fine', () => {
    const eez = setup({ status: 'failed' });
    expect(screen.getByRole('alert')).toHaveTextContent(/didn’t load/);
    expect(screen.getByRole('alert')).toHaveTextContent(/rest of the map is unaffected/);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(eez.onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows no failure for outlines that are switched off', () => {
    setup({ visible: false, status: 'failed' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says outlines are loading', () => {
    setup({ status: 'loading' });
    expect(screen.getByRole('status')).toHaveTextContent(/Loading outlines/);
  });

  describe('starts collapsed, with its state still visible', () => {
    const header = () => screen.getByRole('button', { name: /Geographic context/ });

    it('is collapsed by default and says whether the outlines are on', () => {
      setup({ open: false });
      expect(header()).toHaveAttribute('aria-expanded', 'false');
      expect(header()).toHaveTextContent('Pacific EEZ on');
      expect(screen.queryByRole('checkbox', { name: /Pacific EEZ boundaries/ })).toBeNull();
    });

    it('says when the outlines are off', () => {
      setup({ open: false, visible: false });
      expect(header()).toHaveTextContent('Pacific EEZ off');
    });

    it('opens and closes without touching the outlines or the map view', () => {
      const eez = setup({ open: false });
      fireEvent.click(header());
      expect(header()).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('checkbox', { name: /Pacific EEZ boundaries/ })).toBeChecked();
      fireEvent.click(header());
      expect(header()).toHaveAttribute('aria-expanded', 'false');
      expect(eez.onVisibleChange).not.toHaveBeenCalled();
      expect(eez.onView).not.toHaveBeenCalled();
      expect(eez.onRetry).not.toHaveBeenCalled();
    });

    it('is a real button that names the region it controls, so the keyboard and screen readers work', () => {
      setup({ open: false });
      expect(header().tagName).toBe('BUTTON');
      expect(header()).toHaveAttribute('aria-controls', 'map-panel-section-geographic');
      fireEvent.click(header());
      expect(document.getElementById('map-panel-section-geographic')).not.toBeNull();
    });
  });
});
