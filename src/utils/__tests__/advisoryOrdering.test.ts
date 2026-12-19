/**
 * Which advisory is the latest (TD-013, TD-014). The agreed rules:
 *
 *   valid issue time          eligible for chronological ordering
 *   missing or invalid time   issue time unavailable; never the latest; kept in the list (analysts may need it)
 *   all invalid               the latest cannot be established
 *   mixed                     the latest is chosen from the valid ones, with a warning that some cannot be ordered
 *   the same issue time       API order never decides; the runs are said to SHARE the latest time, not ranked
 *   nothing is invented       the event date, a file date and the current time are never used as an issue time
 */
import type { EventRecord } from '@/data/eventRecords';
import { buildAdvisoryStatus } from '../forecastInsight';
import {
  advisoryOrderingNotes,
  countNewerAdvisories,
  defaultForecastRecord,
  groupForecastRuns,
  issueTimeMs,
  issueTimeOf,
  listForecastRuns,
  newestUsableRun,
  stableIdOrder,
} from '../forecastRuns';

const rec = (id: string, over: Partial<EventRecord> = {}): EventRecord =>
  ({
    id,
    name: 'Xavier',
    date: '2026-11-18',
    isForecast: true,
    countryCode: 'CK',
    ...over,
  }) as EventRecord;
const t = (hhmm: string) => `2026-11-18T${hhmm}:00Z`;
const ids = (runs: Array<{ id: string }>) => runs.map(r => r.id);

describe('issueTimeMs: the advisory issue time, and nothing else', () => {
  it('reads a valid track issue time', () => {
    expect(issueTimeMs({ trackIssuedTime: t('18:00') })).toBe(Date.parse(t('18:00')));
    expect(issueTimeOf({ trackIssuedTime: t('18:00') })).toBe(t('18:00'));
  });

  it.each([
    [undefined],
    [null],
    [''],
    ['   '],
    ['garbage'],
    ['2026-13-45T99:99:99Z'],
    [{}],
    [12345],
  ])('reads %p as unavailable', value => {
    expect(issueTimeMs({ trackIssuedTime: value as never })).toBeNull();
    expect(issueTimeOf({ trackIssuedTime: value as never })).toBeNull();
  });

  it('does not use the event date, however plausible it looks', () => {
    const r = rec('a', { date: '2026-11-18T18:00:00Z' }); // a perfectly good ISO time, in the WRONG field
    expect(issueTimeMs(r)).toBeNull();
  });

  it('does not use the current time', () => {
    jest.useFakeTimers().setSystemTime(Date.parse('2026-12-03T00:00:00Z'));
    expect(issueTimeMs({})).toBeNull();
    jest.useRealTimers();
  });
});

describe('TD-013: advisories without a usable issue time', () => {
  const mixed = () => [
    rec('a', { trackIssuedTime: t('06:00') }),
    rec('bad', { trackIssuedTime: 'garbage' }),
    rec('b', { trackIssuedTime: t('18:00') }),
    rec('none'), // no trackIssuedTime at all, though it has an event date
  ];

  it('keeps them in the list, last, with their issue time unavailable (null)', () => {
    const runs = listForecastRuns(mixed(), 'CK');
    expect(ids(runs)).toEqual(['b', 'a', 'bad', 'none']);
    expect(runs.find(r => r.id === 'bad')!.issuedAt).toBeNull();
    expect(runs.find(r => r.id === 'none')!.issuedAt).toBeNull(); // the event date is not used in its place
  });

  it('never flags one as the latest, whatever else is in the list', () => {
    const runs = listForecastRuns(mixed(), 'CK');
    expect(runs.filter(r => r.isLatest).map(r => r.id)).toEqual(['b']);
    expect(runs.find(r => r.id === 'bad')!.isLatest).toBe(false);
    expect(runs.find(r => r.id === 'none')!.isLatest).toBe(false);
  });

  it('chooses the latest from the valid ones and warns that some cannot be ordered', () => {
    const runs = listForecastRuns(mixed(), 'CK');
    expect(advisoryOrderingNotes(runs)).toEqual([
      '2 advisories have no usable issue time and cannot be ordered: they are listed last and never treated as the latest.',
    ]);
    expect(advisoryOrderingNotes(runs.filter(r => r.id !== 'none'))[0]).toContain(
      '1 advisory has no usable issue time'
    );
  });

  it('says the latest cannot be established when none has a usable issue time, and flags none as latest', () => {
    const runs = listForecastRuns([rec('x', { trackIssuedTime: 'bad' }), rec('y')], 'CK');
    expect(runs.some(r => r.isLatest)).toBe(false);
    expect(advisoryOrderingNotes(runs)).toEqual([
      'The latest advisory cannot be established: no advisory has a usable issue time.',
    ]);
  });

  it('says nothing when every advisory can be ordered', () => {
    const runs = listForecastRuns(
      [rec('a', { trackIssuedTime: t('06:00') }), rec('b', { trackIssuedTime: t('12:00') })],
      'CK'
    );
    expect(advisoryOrderingNotes(runs)).toEqual([]);
  });

  it('opens a run with a valid issue time by default, never one without', () => {
    expect(defaultForecastRecord(mixed())?.id).toBe('b');
    // even when the one without would sort first by id, or by event date
    expect(
      defaultForecastRecord([rec('0', {}), rec('9', { trackIssuedTime: t('06:00') })])?.id
    ).toBe('9');
  });

  it('still opens something, deterministically, when none has a valid time (and does not claim it is the latest)', () => {
    const records = [rec('30'), rec('4'), rec('x', { trackIssuedTime: 'bad' })];
    expect(defaultForecastRecord(records)?.id).toBe('4');
    expect(defaultForecastRecord([...records].reverse())?.id).toBe('4');
    expect(listForecastRuns(records, 'CK').some(r => r.isLatest)).toBe(false);
  });

  it('prefers a usable run with a valid time over a newer-looking failed one, as before', () => {
    const records = [
      rec('ok', { trackIssuedTime: t('06:00'), modelRunStatus: 'complete' }),
      rec('failed', { trackIssuedTime: t('18:00'), modelRunStatus: 'failed' }),
      rec('undated', { modelRunStatus: 'complete' }),
    ];
    expect(defaultForecastRecord(records)?.id).toBe('ok');
  });

  it('gives a selected advisory with no issue time an "unknown time" status: not latest, not current', () => {
    for (const issuedAt of [null, undefined, '', 'garbage']) {
      const status = buildAdvisoryStatus({
        issuedAt,
        latestIssuedAt: t('18:00'),
        now: Date.parse(t('19:00')),
      });
      expect(status.kind).toBe('unknown-time');
      expect(status.age).toBeNull(); // freshness unverified; priorities treat an unknown age as stale
    }
  });

  it('does not count an undated run as newer or older when counting newer advisories', () => {
    const runs = listForecastRuns(mixed(), 'CK');
    expect(countNewerAdvisories(runs, 'Xavier', t('06:00'))).toBe(1); // only b
  });

  it('groups them with their storm but never lets them make the storm active or newest', () => {
    const runs = listForecastRuns([rec('bad', { trackIssuedTime: 'garbage' }), rec('none')], 'CK');
    const [group] = groupForecastRuns(runs, Date.parse(t('19:00')));
    expect(group.active).toBe(false);
    expect(group.newestIssuedAt).toBeNull();
    expect(ids(group.runs)).toEqual(['bad', 'none'].sort(stableIdOrder));
    // and with a valid run present, that run leads
    const withValid = groupForecastRuns(listForecastRuns(mixed(), 'CK'), Date.parse(t('19:00')))[0];
    expect(withValid.runs[0].id).toBe('b');
    expect(withValid.newestIssuedAt).toBe(t('18:00'));
    expect(newestUsableRun(withValid).id).toBe('b');
  });
});

describe('TD-014: advisories with the same issue time', () => {
  const x = () => rec('x', { trackIssuedTime: t('18:00') });
  const y = () => rec('y', { trackIssuedTime: t('18:00') });

  it('does not let the order the API returned them decide anything', () => {
    const forward = listForecastRuns([x(), y()], 'CK');
    const reversed = listForecastRuns([y(), x()], 'CK');
    expect(forward).toEqual(reversed);
    expect(defaultForecastRecord([x(), y()])?.id).toBe(defaultForecastRecord([y(), x()])?.id);
  });

  it('says they share the latest issue time, flags both, and ranks neither newer', () => {
    const runs = listForecastRuns([x(), y()], 'CK');
    expect(runs.map(r => r.isLatest)).toEqual([true, true]);
    expect(runs.map(r => r.sharesLatestIssueTime)).toEqual([true, true]);
    expect(advisoryOrderingNotes(runs)).toEqual([
      '2 advisories share the latest issue time; their order cannot be established.',
    ]);
  });

  it('flags only the runs at the latest time, not an earlier advisory of the same storm', () => {
    const runs = listForecastRuns([x(), y(), rec('old', { trackIssuedTime: t('06:00') })], 'CK');
    expect(runs.find(r => r.id === 'old')).toMatchObject({ isLatest: false });
    expect(runs.find(r => r.id === 'old')!.sharesLatestIssueTime).toBeUndefined();
  });

  it('does not treat a tie among OLDER advisories as a problem', () => {
    const runs = listForecastRuns(
      [
        rec('n', { trackIssuedTime: t('18:00') }),
        rec('p', { trackIssuedTime: t('06:00') }),
        rec('q', { trackIssuedTime: t('06:00') }),
      ],
      'CK'
    );
    expect(advisoryOrderingNotes(runs)).toEqual([]);
    expect(runs.filter(r => r.isLatest).map(r => r.id)).toEqual(['n']);
  });

  it('keeps each storm separate: a tie in one does not touch another', () => {
    const runs = listForecastRuns(
      [x(), y(), rec('w', { name: 'Wati', trackIssuedTime: t('18:00') })],
      'CK'
    );
    expect(runs.find(r => r.id === 'w')).toMatchObject({ isLatest: true });
    expect(runs.find(r => r.id === 'w')!.sharesLatestIssueTime).toBeUndefined();
  });

  it('does not call one tied run "older" or "superseded" because of the other', () => {
    // each of the two sees the other's issue time as the latest: not newer, so not "older"
    expect(
      buildAdvisoryStatus({
        issuedAt: t('18:00'),
        latestIssuedAt: t('18:00'),
        now: Date.parse(t('19:00')),
      }).kind
    ).toBe('latest');
    const runs = listForecastRuns([x(), y()], 'CK');
    expect(countNewerAdvisories(runs, 'Xavier', t('18:00'))).toBe(0); // neither is newer than the other
    expect(
      buildAdvisoryStatus({ issuedAt: t('18:00'), latestIssuedAt: t('18:00') }).newer
    ).toBeNull();
  });

  it('puts issue time first: an earlier run never outranks a later one because of its id', () => {
    const runs = listForecastRuns(
      [rec('999', { trackIssuedTime: t('06:00') }), rec('1', { trackIssuedTime: t('12:00') })],
      'CK'
    );
    expect(ids(runs)).toEqual(['1', '999']);
    expect(runs[0].isLatest).toBe(true);
  });

  it('uses id order only to display and default tied runs, numerically for numeric ids, and says nothing more', () => {
    expect(stableIdOrder('9', '10')).toBeLessThan(0); // 9 before 10, not "10" before "9"
    expect(stableIdOrder('10', '9')).toBeGreaterThan(0);
    expect(stableIdOrder('a', 'b')).toBeLessThan(0);
    expect(stableIdOrder('7', '7')).toBe(0);
    expect(stableIdOrder('2', 'x')).toBeLessThan(0); // numbers before text, a fixed rule
    const runs = listForecastRuns(
      [rec('10', { trackIssuedTime: t('18:00') }), rec('9', { trackIssuedTime: t('18:00') })],
      'CK'
    );
    expect(ids(runs)).toEqual(['9', '10']);
    // not chronology: both are flagged latest and share the time
    expect(runs.every(r => r.isLatest && r.sharesLatestIssueTime)).toBe(true);
  });

  it('opens the same default whichever way a tie arrives, and prefers a completed run over a failed tied one', () => {
    const failed = rec('1', { trackIssuedTime: t('18:00'), modelRunStatus: 'failed' });
    const done = rec('2', { trackIssuedTime: t('18:00'), modelRunStatus: 'complete' });
    expect(defaultForecastRecord([failed, done])?.id).toBe('2');
    expect(defaultForecastRecord([done, failed])?.id).toBe('2');
  });

  it('keeps a tied group in a fixed order in the storm list too', () => {
    const [a] = groupForecastRuns(listForecastRuns([x(), y()], 'CK'), Date.parse(t('19:00')));
    const [b] = groupForecastRuns(listForecastRuns([y(), x()], 'CK'), Date.parse(t('19:00')));
    expect(ids(a.runs)).toEqual(ids(b.runs));
  });
});
