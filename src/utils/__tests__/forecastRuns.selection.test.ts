/**
 * Advisory selection: which run is the latest, which opens by default, how many are newer (TD-002, P0).
 * Expected values are worked out by hand from the rules in forecastRuns.ts, not read back from its output.
 */
import type { EventRecord } from '@/data/eventRecords';
import {
  assessmentGap,
  countNewerAdvisories,
  defaultForecastRecord,
  groupForecastRuns,
  isModeEventId,
  listForecastRuns,
  newestUsableRun,
  stormNameOf,
  STORM_ACTIVE_WITHIN_HOURS,
} from '../forecastRuns';

const rec = (id: string, over: Partial<EventRecord> = {}): EventRecord =>
  ({ id, name: 'Xavier', date: '', isForecast: true, countryCode: 'CK', ...over }) as EventRecord;
const at = (hhmm: string, day = '18') => `2026-11-${day}T${hhmm}:00Z`;
const ids = (runs: Array<{ id: string; isLatest?: boolean }>) => runs.map(r => r.id);

describe('listForecastRuns', () => {
  it('orders same-day advisories by issue time, not by their calendar date, and flags only the newest', () => {
    // all three have the same record date (18 Nov); the issue times differ by hours
    const records = [
      rec('06', { date: '2026-11-18', trackIssuedTime: at('06:00') }),
      rec('18', { date: '2026-11-18', trackIssuedTime: at('18:00') }),
      rec('12', { date: '2026-11-18', trackIssuedTime: at('12:00') }),
    ];
    const runs = listForecastRuns(records, 'CK');
    expect(ids(runs)).toEqual(['18', '12', '06']);
    expect(runs.map(r => r.isLatest)).toEqual([true, false, false]);
  });

  it('falls back to the record date when a run has no issue time', () => {
    const runs = listForecastRuns(
      [rec('old', { date: '2026-11-17' }), rec('new', { date: '2026-11-19' })],
      'CK'
    );
    expect(ids(runs)).toEqual(['new', 'old']);
  });

  it('flags the newest advisory of each storm as latest, matching storm names without regard to case', () => {
    const runs = listForecastRuns(
      [
        rec('a1', { cycloneName: '2026111806_Xavier', trackIssuedTime: at('06:00') }),
        rec('a2', { cycloneName: '2026111818_XAVIER', trackIssuedTime: at('18:00') }),
        rec('w1', { cycloneName: '2026111712_Wati', trackIssuedTime: at('12:00', '17') }),
      ],
      'CK'
    );
    expect(runs.filter(r => r.isLatest).map(r => r.storm)).toEqual(['XAVIER', 'Wati']);
  });

  it('lists only forecasts of the country asked for', () => {
    const runs = listForecastRuns(
      [
        rec('mine', { trackIssuedTime: at('06:00') }),
        rec('other-country', { countryCode: 'WS', trackIssuedTime: at('07:00') }),
        rec('assessment', { isForecast: false, trackIssuedTime: at('08:00') }),
      ],
      'CK'
    );
    expect(ids(runs)).toEqual(['mine']);
    expect(listForecastRuns([], 'CK')).toEqual([]);
  });

  it('passes the run status and error through, so the picker can say what happened to a run', () => {
    const [run] = listForecastRuns(
      [
        rec('r', {
          trackIssuedTime: at('06:00'),
          modelRunStatus: 'failed',
          modelRunError: 'out of memory',
        }),
      ],
      'CK'
    );
    expect(run).toMatchObject({ status: 'failed', error: 'out of memory' });
  });

  /**
   * KNOWN DEFECTS, pinned so a fix is a deliberate change (see WORKING.md, TD-013 and TD-014). Neither is a
   * scientific rule; both are in how "latest" is chosen, so the intended behaviour needs agreeing first.
   */
  describe('known defects in choosing "latest" (TD-013, TD-014)', () => {
    it('TD-013: a run whose issue time is unreadable text sorts first and is flagged Latest', () => {
      const records = [
        rec('a', { trackIssuedTime: at('06:00') }),
        rec('b', { trackIssuedTime: at('18:00') }),
        rec('bad', { trackIssuedTime: 'garbage' }),
      ];
      const runs = listForecastRuns(records, 'CK');
      expect(ids(runs)[0]).toBe('bad'); // wanted: 'b'
      expect(runs[0].isLatest).toBe(true);
      // ...while the run that opens by default, and the storm grouping, rank the unreadable one oldest
      expect(defaultForecastRecord(records)?.id).toBe('b');
      expect(ids(groupForecastRuns(runs, Date.parse(at('20:00')))[0].runs)[0]).toBe('b');
    });

    it('TD-013: a run with no issue time and no date sorts after the real ones, as it should', () => {
      const runs = listForecastRuns(
        [rec('blank'), rec('a', { trackIssuedTime: at('06:00') })],
        'CK'
      );
      expect(ids(runs)).toEqual(['a', 'blank']);
    });

    it('TD-014: with identical issue times, "latest" depends on the order the API returned them', () => {
      const x = rec('x', { trackIssuedTime: at('18:00') });
      const y = rec('y', { trackIssuedTime: at('18:00') });
      expect(listForecastRuns([x, y], 'CK').find(r => r.isLatest)?.id).toBe('x');
      expect(listForecastRuns([y, x], 'CK').find(r => r.isLatest)?.id).toBe('y'); // wanted: the same run both times
    });
  });
});

describe('defaultForecastRecord (what opens first)', () => {
  it('is the newest run that completed, skipping a newer pending, failed or superseded one', () => {
    const records = [
      rec('done-old', { trackIssuedTime: at('06:00'), modelRunStatus: 'complete' }),
      rec('done-new', { trackIssuedTime: at('12:00'), modelRunStatus: 'complete' }),
      rec('pending', { trackIssuedTime: at('15:00'), modelRunStatus: 'running' }),
      rec('failed', { trackIssuedTime: at('18:00'), modelRunStatus: 'failed' }),
    ];
    expect(defaultForecastRecord(records)?.id).toBe('done-new');
  });

  it('treats a run with no recorded status as usable', () => {
    expect(defaultForecastRecord([rec('hand', { trackIssuedTime: at('06:00') })])?.id).toBe('hand');
  });

  it('falls back to the newest run when none completed, and to nothing when there are none', () => {
    const records = [
      rec('f1', { trackIssuedTime: at('06:00'), modelRunStatus: 'failed' }),
      rec('f2', { trackIssuedTime: at('12:00'), modelRunStatus: 'failed' }),
    ];
    expect(defaultForecastRecord(records)?.id).toBe('f2');
    expect(defaultForecastRecord([])).toBeUndefined();
  });

  it('does not change the list it is given', () => {
    const records = [
      rec('a', { trackIssuedTime: at('06:00') }),
      rec('b', { trackIssuedTime: at('18:00') }),
    ];
    defaultForecastRecord(records);
    expect(ids(records)).toEqual(['a', 'b']);
  });
});

describe('countNewerAdvisories', () => {
  const runs = [
    { storm: 'Xavier', issuedAt: at('06:00'), status: 'complete' },
    { storm: 'Xavier', issuedAt: at('12:00'), status: 'complete' },
    { storm: 'Xavier', issuedAt: at('15:00'), status: 'running' },
    { storm: 'Xavier', issuedAt: at('18:00'), status: undefined },
    { storm: 'Wati', issuedAt: at('21:00'), status: 'complete' },
  ];

  it('counts completed (or unstated) advisories of the same storm issued strictly after', () => {
    expect(countNewerAdvisories(runs, 'Xavier', at('06:00'))).toBe(2); // 12:00 and 18:00; not the running 15:00
    expect(countNewerAdvisories(runs, 'Xavier', at('12:00'))).toBe(1);
    expect(countNewerAdvisories(runs, 'Xavier', at('18:00'))).toBe(0); // nothing newer than the newest
  });

  it('does not count an advisory issued at exactly the same time', () => {
    expect(countNewerAdvisories([{ storm: 'X', issuedAt: at('12:00') }], 'X', at('12:00'))).toBe(0);
  });

  it('ignores other storms and matches the storm name without regard to case', () => {
    expect(countNewerAdvisories(runs, 'xavier', at('06:00'))).toBe(2);
    expect(countNewerAdvisories(runs, 'Wati', at('06:00'))).toBe(1);
  });

  it('is 0 when it cannot tell: no reference time, an unreadable one, or no storm', () => {
    expect(countNewerAdvisories(runs, 'Xavier', null)).toBe(0);
    expect(countNewerAdvisories(runs, 'Xavier', undefined)).toBe(0);
    expect(countNewerAdvisories(runs, 'Xavier', 'garbage')).toBe(0);
    expect(countNewerAdvisories(runs, '', at('06:00'))).toBe(0);
    expect(countNewerAdvisories([], 'Xavier', at('06:00'))).toBe(0);
  });

  it('skips a newer run whose own time is unreadable rather than counting it', () => {
    expect(countNewerAdvisories([{ storm: 'X', issuedAt: 'garbage' }], 'X', at('06:00'))).toBe(0);
  });
});

describe('stormNameOf', () => {
  it.each([
    [{ cycloneName: '2026101718_Wati', name: 'x' }, 'Wati'],
    [{ cycloneName: '20261017_Wati', name: 'x' }, 'Wati'], // 8-digit stamp
    [{ cycloneName: '202610171812_Wati', name: 'x' }, 'Wati'], // 12-digit stamp
    [{ cycloneName: '2026_Wati', name: 'x' }, '2026_Wati'], // too short to be a stamp: left alone
    [{ cycloneName: undefined, name: 'Tropical Cyclone Xavier' }, 'Tropical Cyclone Xavier'],
    [{ cycloneName: '', name: '2026111818_Xavier' }, 'Xavier'],
    [{ cycloneName: '  Lola  ', name: '' }, 'Lola'],
    [{ cycloneName: undefined, name: '' }, ''],
  ])('%j gives %j', (input, expected) => {
    expect(stormNameOf(input as never)).toBe(expected);
  });
});

describe('groupForecastRuns and newestUsableRun', () => {
  const NOW = Date.parse(at('18:00', '21'));
  const run = (id: string, storm: string, issuedAt: string, status?: string) => ({
    id,
    storm,
    issuedAt,
    status,
    isLatest: false,
  });

  it('calls a storm active up to 72 hours after its newest advisory, and past after that', () => {
    expect(STORM_ACTIVE_WITHIN_HOURS).toBe(72);
    const exactly72 = new Date(NOW - 72 * 3_600_000).toISOString();
    const justOver = new Date(NOW - 72 * 3_600_000 - 1).toISOString();
    expect(groupForecastRuns([run('a', 'A', exactly72)], NOW)[0].active).toBe(true);
    expect(groupForecastRuns([run('a', 'A', justOver)], NOW)[0].active).toBe(false);
  });

  it('never calls a storm active when its newest time is unreadable', () => {
    expect(groupForecastRuns([run('a', 'A', 'garbage')], NOW)[0].active).toBe(false);
  });

  it('puts active storms first, then past ones, newest first within each', () => {
    const groups = groupForecastRuns(
      [
        run('past-old', 'PastOld', at('06:00', '01')),
        run('act-old', 'ActOld', at('06:00', '20')),
        run('past-new', 'PastNew', at('06:00', '10')),
        run('act-new', 'ActNew', at('12:00', '21')),
      ],
      NOW
    );
    expect(groups.map(g => g.storm)).toEqual(['ActNew', 'ActOld', 'PastNew', 'PastOld']);
  });

  it('keeps one storm’s advisories together, newest first, however they arrive', () => {
    const [group] = groupForecastRuns(
      [run('m', 'X', at('12:00')), run('o', 'X', at('06:00')), run('n', 'x', at('18:00'))],
      NOW
    );
    expect(ids(group.runs)).toEqual(['n', 'm', 'o']);
    expect(group.newestIssuedAt).toBe(at('18:00'));
  });

  it('opens a storm on its newest advisory that has results, else its newest', () => {
    const [group] = groupForecastRuns(
      [run('failed', 'X', at('18:00'), 'failed'), run('ok', 'X', at('12:00'), 'complete')],
      NOW
    );
    expect(newestUsableRun(group).id).toBe('ok');
    const [allFailed] = groupForecastRuns(
      [run('f1', 'X', at('06:00'), 'failed'), run('f2', 'X', at('12:00'), 'failed')],
      NOW
    );
    expect(newestUsableRun(allFailed).id).toBe('f2');
  });
});

describe('assessmentGap: an assessment of an older storm beside a live forecast', () => {
  const forecast = rec('f', { name: 'Xavier', date: '2026-11-18' });
  const assessment = (date: string, over: Partial<EventRecord> = {}) =>
    rec('a', { isForecast: false, name: 'Lola', date, ...over });

  it('flags a gap of 30 days or more, and not one day less (the stated limit)', () => {
    expect(assessmentGap(forecast, assessment('2026-10-19'))).toEqual({
      forecastStorm: 'Xavier',
      assessmentName: 'Lola',
    }); // exactly 30 days
    expect(assessmentGap(forecast, assessment('2026-10-20'))).toBeNull(); // 29 days
  });

  it('stays quiet when the assessment names the same storm, in its name, track name or aliases', () => {
    expect(
      assessmentGap(forecast, assessment('2020-01-01', { name: 'Tropical Cyclone Xavier' }))
    ).toBeNull();
    expect(
      assessmentGap(forecast, assessment('2020-01-01', { cycloneName: '2026111718_xavier' }))
    ).toBeNull();
    expect(assessmentGap(forecast, assessment('2020-01-01', { aliases: ['XAVIER'] }))).toBeNull();
  });

  it('stays quiet when it cannot tell: a missing record, a forecast as "assessment", no storm name, or bad dates', () => {
    expect(assessmentGap(null, assessment('2020-01-01'))).toBeNull();
    expect(assessmentGap(forecast, undefined)).toBeNull();
    expect(assessmentGap(forecast, assessment('2020-01-01', { isForecast: true }))).toBeNull();
    expect(
      assessmentGap(rec('f', { name: '', cycloneName: '' }), assessment('2020-01-01'))
    ).toBeNull();
    expect(assessmentGap(forecast, assessment('not a date'))).toBeNull();
    expect(assessmentGap(rec('f', { date: '' }), assessment('2020-01-01'))).toBeNull();
  });
});

describe('isModeEventId', () => {
  const runs = [{ id: 'run-1' }, { id: 'run-2' }];
  it('is true for the assessment or any forecast run, false for a filter the user applied', () => {
    expect(isModeEventId('assess', runs, 'assess')).toBe(true);
    expect(isModeEventId('run-2', runs, 'assess')).toBe(true);
    expect(isModeEventId('other', runs, 'assess')).toBe(false);
    expect(isModeEventId('run-1', runs)).toBe(true);
    expect(isModeEventId('assess', runs, null)).toBe(false);
  });
});
