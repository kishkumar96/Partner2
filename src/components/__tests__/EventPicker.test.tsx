import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import EventPicker from '../EventPicker';
import { groupForecastRuns, type ForecastRun } from '@/utils/forecastRuns';

const runs: ForecastRun[] = [
  { id: '10', storm: 'Wati', issuedAt: '2026-10-19T12:00:00Z', status: 'complete', isLatest: true },
  {
    id: '10-run-11',
    storm: 'Wati',
    issuedAt: '2026-10-19T00:00:00Z',
    status: 'complete',
    isLatest: false,
  },
];
const observed = [
  { id: '3', name: 'Cyclone Meena', date: '2005-02-01' },
  { id: '9', name: 'Placeholder', date: '' },
];

function renderPicker(onPick = jest.fn()) {
  render(
    <EventPicker
      label="Wati · issued 19 Oct 12:00 UTC"
      stormGroups={groupForecastRuns(runs, Date.parse('2026-11-02T00:00:00Z'))}
      observedEvents={observed}
      activeId="10"
      onPick={onPick}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /Wati · issued/ }));
  return onPick;
}

describe('EventPicker', () => {
  it('lists advisories under their storm, not as separate events, and the observed events', () => {
    renderPicker();
    const dialog = screen.getByRole('dialog', { name: 'Choose an event' });
    const storms = within(dialog).getByRole('region', { name: 'Forecast storms' });
    expect(storms).toHaveTextContent('Wati');
    expect(storms).toHaveTextContent('2 advisories');
    expect(within(storms).getAllByRole('button')).toHaveLength(2);
    // The group's clock is 2 Nov, two weeks after the newest advisory: the storm is past, so the picker says
    // "Last received" beside it, never "Latest" next to "past"
    expect(storms).toHaveTextContent('past');
    expect(within(storms).getByRole('button', { current: true })).toHaveTextContent(
      'Last received'
    );
    expect(within(storms).queryByText('Latest')).toBeNull();
    const events = within(dialog).getByRole('region', { name: 'Observed events' });
    expect(events).toHaveTextContent('Cyclone Meena');
    expect(events).toHaveTextContent('1 Feb 2005');
    expect(events).toHaveTextContent('date not recorded');
  });

  it('picks an advisory or an event, and closes', () => {
    const onPick = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: /19 Oct 00:00/ }));
    expect(onPick).toHaveBeenCalledWith('10-run-11');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('searches by name or year', () => {
    renderPicker();
    fireEvent.change(screen.getByPlaceholderText('Search storms and events'), {
      target: { value: '2005' },
    });
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).queryByRole('region', { name: 'Forecast storms' })
    ).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent('Cyclone Meena');
  });

  it('closes on Escape and marks the key handled, so the side panels stay open', () => {
    renderPicker();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  describe('keyboard', () => {
    it('moves focus into the search box when the list opens, so typing filters at once', () => {
      renderPicker();
      expect(screen.getByPlaceholderText('Search storms and events')).toHaveFocus();
    });

    it('moves through the search box and the items with the arrow keys, and stops at the ends', () => {
      renderPicker();
      const dialog = screen.getByRole('dialog', { name: 'Choose an event' });
      const search = screen.getByPlaceholderText('Search storms and events');
      const items = within(dialog).getAllByRole('button');
      fireEvent.keyDown(search, { key: 'ArrowDown' });
      expect(items[0]).toHaveFocus();
      fireEvent.keyDown(items[0], { key: 'ArrowDown' });
      expect(items[1]).toHaveFocus();
      fireEvent.keyDown(items[1], { key: 'ArrowUp' });
      expect(items[0]).toHaveFocus();
      fireEvent.keyDown(items[0], { key: 'ArrowUp' });
      expect(search).toHaveFocus();
      fireEvent.keyDown(search, { key: 'ArrowUp' });
      expect(search).toHaveFocus();
      const last = items[items.length - 1];
      last.focus();
      fireEvent.keyDown(last, { key: 'ArrowDown' });
      expect(last).toHaveFocus();
    });

    it('closes and gives focus back to the trigger after a pick, instead of dropping it to the page', () => {
      const onPick = renderPicker();
      const trigger = screen.getByRole('button', { name: /Wati · issued/ });
      fireEvent.click(screen.getByRole('button', { name: /Issued 19 Oct 00:00 UTC/ }));
      expect(onPick).toHaveBeenCalledWith('10-run-11');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(trigger).toHaveFocus();
    });

    it('returns focus to the trigger on Escape', () => {
      renderPicker();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('button', { name: /Wati · issued/ })).toHaveFocus();
    });

    it('takes focus when it replaces the picker that was used (the header swaps it for a loading line)', () => {
      const onPick = renderPicker();
      fireEvent.click(screen.getByRole('button', { name: /Issued 19 Oct 00:00 UTC/ }));
      expect(onPick).toHaveBeenCalled();
      // The old trigger is gone and focus fell to the body; a new picker appears
      document.body.focus();
      cleanup();
      render(
        <EventPicker
          label="Wati · issued 19 Oct 00:00 UTC"
          stormGroups={groupForecastRuns(runs, Date.parse('2026-11-02T00:00:00Z'))}
          observedEvents={observed}
          activeId="10-run-11"
          onPick={jest.fn()}
        />
      );
      expect(screen.getByRole('button', { name: /Wati · issued/ })).toHaveFocus();
    });

    it('does not take focus when the user has moved it elsewhere', () => {
      renderPicker();
      fireEvent.click(screen.getByRole('button', { name: /Issued 19 Oct 00:00 UTC/ }));
      cleanup();
      const other = document.createElement('button');
      document.body.appendChild(other);
      other.focus();
      render(
        <EventPicker
          label="x"
          stormGroups={groupForecastRuns(runs, Date.parse('2026-11-02T00:00:00Z'))}
          observedEvents={observed}
          activeId="10"
          onPick={jest.fn()}
        />
      );
      expect(other).toHaveFocus();
      other.remove();
    });
  });
});

describe('EventPicker advisory without an issue time', () => {
  it('says the issue time is not recorded instead of "Issued an earlier advisory"', () => {
    const undated: ForecastRun[] = [
      {
        id: '8',
        storm: 'Lola',
        issuedAt: null,
        status: 'complete',
        isLatest: true,
      } as unknown as ForecastRun,
    ];
    render(
      <EventPicker
        label="TC Lola"
        stormGroups={groupForecastRuns(undated, Date.parse('2026-12-08T00:00:00Z'))}
        observedEvents={[]}
        activeId="8"
        onPick={jest.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /TC Lola/ }));
    const storms = screen.getByRole('region', { name: 'Forecast storms' });
    expect(storms).toHaveTextContent('Advisory (issue time not recorded)');
    expect(storms).not.toHaveTextContent('Issued an earlier advisory');
  });
});
