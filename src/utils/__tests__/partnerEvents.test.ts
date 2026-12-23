import { listForecastRuns } from '../forecastRuns';
import {
  annotateEventTypeNames,
  attachModelRunDetails,
  prepareEventRows,
  isRunOnlyEventRow,
  expandEventModelRuns,
  inferEventTrackId,
  linkEventRisksFromModelRuns,
  normalizePartnerEventRecords,
  normalizePartnerEventRow,
  scopeRiskRowsToEvent,
} from '../partnerEvents';

const rows = [49, 50, 51, 60, 70].map(id => ({ id, country: 1 }));
const ids = (list: Array<Record<string, unknown>>) => list.map(r => r.id);

describe('normalizePartnerEventRow', () => {
  it('reads Event.risks into backendRiskIds as strings', () => {
    const e = normalizePartnerEventRow('VU', {
      id: 11,
      title: 'TC Example',
      risks: [49, '50', 51],
    });
    expect(e?.id).toBe('11');
    expect(e?.backendRiskIds).toEqual(['49', '50', '51']);
  });

  it('flags forecasts by data_source, not by a stray "ref" in the title', () => {
    expect(
      normalizePartnerEventRow('VU', { id: 1, title: 'TC', data_source: 'rapid_exposure_forecast' })
        ?.isForecast
    ).toBe(true);
    expect(normalizePartnerEventRow('VU', { id: 2, title: 'Ref Island Flood' })?.isForecast).toBe(
      false
    );
    expect(
      normalizePartnerEventRow('VU', { id: 3, title: 'Rapid Exposure Forecast X' })?.isForecast
    ).toBe(true);
  });
});

describe('normalizePartnerEventRecords', () => {
  const event = {
    id: 12,
    title: 'Tropical Cyclone Wati',
    data_source: 'rapid_exposure_forecast',
    cyclone_track: 131,
    risks: [90, 91],
    forecast_runs: [
      {
        id: 22,
        cyclone_track: 131,
        issued_time: '2026-10-17T18:00:00Z',
        status: 'complete',
        risks: [90, 91],
        is_current: true,
      },
      {
        id: 21,
        cyclone_track: 132,
        issued_time: '2026-10-17T12:00:00Z',
        status: 'complete',
        risks: [80, 81],
        is_current: false,
      },
      {
        id: 23,
        cyclone_track: 133,
        issued_time: '2026-10-18T00:00:00Z',
        status: 'failed',
        error: 'model dropped the track',
        risks: [],
        is_current: false,
      },
    ],
  };

  it('keeps the storm’s forecast advisories once its post-disaster run is published (TC01)', () => {
    // The Event now shows the best-track (PDIE) run; its forecast runs are still listed
    const assessed = {
      ...event,
      data_source: 'post_event_assessment',
      is_forecast: false,
      cyclone_track: 140,
      model_run: 30,
      risks: [100, 101],
    };
    const records = normalizePartnerEventRecords('CK', assessed);
    const [base, ...forecasts] = records;
    expect(base).toMatchObject({ id: '12', isForecast: false, backendRiskIds: ['100', '101'] });
    expect(forecasts.map(r => r.id)).toEqual(['12-run-22', '12-run-21', '12-run-23']);
    expect(forecasts.every(r => r.isForecast && r.eventKind === 'forecast')).toBe(true);
    expect(forecasts[1]).toMatchObject({
      forecastRunId: '21',
      backendModelRunIds: ['21'],
      backendCycloneTrackId: '132',
      backendRiskIds: ['80', '81'],
      trackIssuedTime: '2026-10-17T12:00:00Z',
    });
    // The advisory list still has the storm, with its newest advisory first
    expect(listForecastRuns(records, 'CK').map(run => run.id)).toEqual([
      '12-run-23',
      '12-run-22',
      '12-run-21',
    ]);
  });

  it('makes one record per advisory run, each with its own outputs and track', () => {
    const records = normalizePartnerEventRecords('CK', event);
    expect(records).toHaveLength(3);
    const byTime = Object.fromEntries(records.map(r => [r.trackIssuedTime, r]));
    expect(byTime['2026-10-17T12:00:00Z'].backendRiskIds).toEqual(['80', '81']);
    expect(byTime['2026-10-17T12:00:00Z'].backendCycloneTrackId).toBe('132');
    expect(byTime['2026-10-17T18:00:00Z'].backendRiskIds).toEqual(['90', '91']);
  });

  it("names each advisory by its own track, not the Event's current one", () => {
    const named = {
      ...event,
      cyclone_name: '2026101818_Wati',
      forecast_runs: [
        { ...event.forecast_runs[0], cyclone_name: '2026101818_Wati' },
        { ...event.forecast_runs[1], cyclone_name: '2026101812_Wati' },
      ],
    };
    const byTime = Object.fromEntries(
      normalizePartnerEventRecords('CK', named).map(r => [r.trackIssuedTime, r])
    );
    expect(byTime['2026-10-17T18:00:00Z'].cycloneName).toBe('2026101818_Wati');
    expect(byTime['2026-10-17T12:00:00Z'].cycloneName).toBe('2026101812_Wati');
  });

  it("falls back to the Event's name for a run that doesn't carry one (an older backend)", () => {
    const records = normalizePartnerEventRecords('CK', {
      ...event,
      cyclone_name: '2026101818_Wati',
    });
    expect(records.every(r => r.cycloneName === '2026101818_Wati')).toBe(true);
  });

  it('keeps the Event id on the run the Event shows, so existing links still work', () => {
    const records = normalizePartnerEventRecords('CK', event);
    const current = records.find(r => r.forecastRunId === '22');
    const older = records.find(r => r.forecastRunId === '21');
    expect(current?.id).toBe('12');
    expect(older?.id).toBe('12-run-21');
    expect(new Set(records.map(r => r.id)).size).toBe(3);
  });

  it("never gives a run without its own track the Event's track, which is the shown run's", () => {
    const records = normalizePartnerEventRecords('CK', {
      ...event,
      forecast_runs: [event.forecast_runs[0], { ...event.forecast_runs[1], cyclone_track: null }],
    });
    const byTime = Object.fromEntries(records.map(r => [r.trackIssuedTime, r]));
    expect(byTime['2026-10-17T12:00:00Z'].backendCycloneTrackId).toBeUndefined();
    expect(byTime['2026-10-17T18:00:00Z'].backendCycloneTrackId).toBe('131');
  });

  it('carries a failed run as a run with no outputs and its reason', () => {
    const failed = normalizePartnerEventRecords('CK', event).find(r => r.forecastRunId === '23');
    expect(failed?.modelRunStatus).toBe('failed');
    expect(failed?.modelRunError).toBe('model dropped the track');
    expect(failed?.backendRiskIds).toEqual([]);
    expect(failed?.isForecast).toBe(true);
  });

  it('leaves an Event with no runs, or a non-forecast Event, as a single record', () => {
    expect(normalizePartnerEventRecords('CK', { ...event, forecast_runs: [] })).toHaveLength(1);
    expect(
      normalizePartnerEventRecords('CK', {
        id: 5,
        title: 'Harold',
        forecast_runs: event.forecast_runs,
      })
    ).toHaveLength(1);
  });
});

describe('scopeRiskRowsToEvent', () => {
  const forecast = { id: '11', backendRiskIds: ['49', '50', '51'] };
  const historic = { id: '12', backendRiskIds: ['60'] };
  const unlinked = { id: '13', backendRiskIds: [] as string[] };
  const all = [forecast, historic, unlinked];

  it('keeps only the rows listed in Event.risks', () => {
    expect(ids(scopeRiskRowsToEvent(rows, forecast, all))).toEqual([49, 50, 51]);
  });

  it('gives a forecast event with no risks yet nothing, not unrelated rows', () => {
    const pending = { id: '14', backendRiskIds: [] as string[], isForecast: true };
    expect(scopeRiskRowsToEvent(rows, pending, [...all, pending])).toEqual([]);
  });

  it('gives an event with no risks only unlinked rows, never other events’ rows', () => {
    expect(ids(scopeRiskRowsToEvent(rows, unlinked, all))).toEqual([70]);
  });
});

describe('event identity and storm name', () => {
  it('keeps the backend event id and the track’s cyclone name', () => {
    const e = normalizePartnerEventRow('VU', {
      id: 11,
      title: 'Tropical Cyclone Lola',
      cyclone_name: 'LOLA',
    });
    expect(e?.backendEventId).toBe('11');
    expect(e?.cycloneName).toBe('LOLA');
  });
});

describe('model-run linked events', () => {
  const wati = normalizePartnerEventRow('CK', {
    id: 7,
    title: 'Tropical Cyclone Wati',
    event_datetime: '2026-10-19T12:00:00Z',
    model_runs: [4],
  });
  const runRows = [
    { id: 50, model_run: 4, country: null, title: 'TC Wati 2026101912 - regional impacts' },
    { id: 51, model_run: 4, country: null, title: 'TC Wati 2026101912 - regional summary' },
    { id: 41, model_run: null, country: 3, title: 'Regional Impacts' },
  ];

  it('treats an event with model runs as a forecast and keeps the run ids', () => {
    expect(wati?.isForecast).toBe(true);
    expect(wati?.backendModelRunIds).toEqual(['4']);
  });

  it('links the run’s risk rows, which scopeRiskRowsToEvent then returns', () => {
    const [linked] = linkEventRisksFromModelRuns([wati!], runRows);
    expect(linked.backendRiskIds).toEqual(['50', '51']);
    expect(ids(scopeRiskRowsToEvent(runRows, linked, [linked]))).toEqual([50, 51]);
  });

  it('picks the track with the advisory time from the risk titles', () => {
    const tracks = [
      { id: 220, cyclone_name: '2026101812_Wati', issued_time: '2026-10-20T12:00:00Z' },
      { id: 215, cyclone_name: '2026101912_Wati', issued_time: '2026-10-19T12:00:00Z' },
      { id: 9, cyclone_name: '2026101912_Other', issued_time: '2026-10-21T12:00:00Z' },
    ];
    expect(inferEventTrackId(wati!, tracks, runRows)).toBe('215');
    expect(inferEventTrackId(wati!, tracks, [])).toBe('220');
  });
});

describe('event types on the shared API (event/ carries only the type id)', () => {
  const types = [
    { id: 1, event_name: 'Tropical Cyclone - REF' },
    { id: 3, event_name: 'Tropical Cyclone - PDIE' },
  ];
  const row = (id: number, type: number, runs: number[]) => ({
    id,
    title: `Storm ${id}`,
    event_datetime: '2020-04-06T12:00:00Z',
    event_type: type,
    model_runs: runs,
  });
  const normalize = (r: Record<string, unknown>) => {
    const [annotated] = annotateEventTypeNames([r], types);
    return normalizePartnerEventRow('TO', annotated);
  };

  it('reads REF as a forecast and PDIE as observed, whatever the runs say', () => {
    expect(normalize(row(7, 1, [4]))?.isForecast).toBe(true);
    expect(normalize(row(4, 3, [20]))?.isForecast).toBe(false);
    expect(normalize(row(4, 3, []))?.isForecast).toBe(false);
  });

  it('reads the Scenario type as a multi-hazard planning scenario, not a forecast', () => {
    const [annotated] = annotateEventTypeNames(
      [row(9, 4, [])],
      [...types, { id: 4, event_name: 'Scenario' }]
    );
    const scenario = normalizePartnerEventRow('CK', annotated);
    expect(scenario?.eventKind).toBe('scenario');
    expect(scenario?.isForecast).toBe(false);
    expect(scenario?.hazardId).toBe('multi-hazard');
  });

  it('records the kind for REF and PDIE too', () => {
    expect(normalize(row(7, 1, [4]))?.eventKind).toBe('forecast');
    expect(normalize(row(4, 3, []))?.eventKind).toBe('observed');
  });

  it('keeps the hazard without the REF or PDIE suffix', () => {
    expect(normalize(row(4, 3, []))?.eventType).toBe('Tropical Cyclone');
  });

  it('falls back to the old guess when the types are not available', () => {
    const [same] = annotateEventTypeNames([row(7, 1, [4])], []);
    expect(normalizePartnerEventRow('TO', same)?.isForecast).toBe(true);
  });

  it('lets an explicit is_forecast win over the type name', () => {
    expect(normalize({ ...row(4, 1, []), is_forecast: false })?.isForecast).toBe(false);
  });
});

describe('an observed storm that has its own model run', () => {
  const harold = normalizePartnerEventRow('TO', {
    id: 4,
    title: 'Tropical Cyclone Harold',
    event_datetime: '2020-04-06T12:00:00Z',
    is_forecast: false,
    model_runs: [20],
  });
  const rows = [
    { id: 90, model_run: 20, country: 4, title: 'Harold Damaged buildings' },
    { id: 91, model_run: null, country: 4, title: 'Other storm file' },
  ];

  it('is not a forecast when the API says so, though it lists a run', () => {
    expect(harold?.isForecast).toBe(false);
    expect(harold?.backendModelRunIds).toEqual(['20']);
  });

  it('gets only its run’s rows, not the country’s unlinked ones', () => {
    const [linked] = linkEventRisksFromModelRuns([harold!], rows);
    expect(ids(scopeRiskRowsToEvent(rows, linked, [linked]))).toEqual([90]);
  });
});

describe('expandEventModelRuns (the shared API: runs listed as ids, no forecast_runs)', () => {
  const wati = () =>
    normalizePartnerEventRecords('CK', {
      id: 7,
      title: 'Tropical Cyclone Wati',
      country: 3,
      model_runs: [11, 4, 9],
    })[0];
  const risk = (id: number, run: number, stamp: string, title = 'wind swaths') => ({
    id,
    model_run: run,
    title: `TC Wati ${stamp} - ${title}`,
  });
  const riskRows = [
    risk(101, 11, '2026101906'),
    risk(102, 11, '2026101906', 'track distance'),
    risk(41, 4, '2026101912'),
    risk(91, 9, '2026101812'),
  ];
  const tracks = [
    { id: 214, cyclone_name: '2026101906_Wati', issued_time: '2026-10-19T06:00:00Z' },
    { id: 215, cyclone_name: '2026101912_Wati', issued_time: '2026-10-19T12:00:00Z' },
    { id: 210, cyclone_name: '2026101812_Wati', issued_time: '2026-10-18T12:00:00Z' },
    { id: 220, cyclone_name: '2026101812_Wati', issued_time: '2026-10-20T12:00:00Z' },
  ];

  it('makes one record per run, newest advisory first, each with only its own risks', () => {
    const records = expandEventModelRuns([wati()], riskRows, tracks);
    expect(records.map(r => r.forecastRunId)).toEqual(['4', '11', '9']);
    expect(records.map(r => r.trackIssuedTime)).toEqual([
      '2026-10-19T12:00:00Z',
      '2026-10-19T06:00:00Z',
      '2026-10-18T12:00:00Z',
    ]);
    expect(records.map(r => r.backendRiskIds)).toEqual([['41'], ['101', '102'], ['91']]);
    expect(records.every(r => r.modelRunStatus === 'complete')).toBe(true);
  });

  it('keeps the Event id on the newest advisory and ids the others by run', () => {
    const records = expandEventModelRuns([wati()], riskRows, tracks);
    expect(records.map(r => r.id)).toEqual(['7', '7-run-11', '7-run-9']);
  });

  it('names each advisory like a track, so the run picker can group and label it', () => {
    const records = expandEventModelRuns([wati()], riskRows, tracks);
    expect(records.map(r => r.cycloneName)).toEqual([
      '2026101912_Wati',
      '2026101906_Wati',
      '2026101812_Wati',
    ]);
  });

  it('gives each advisory the track that carries its own stamp', () => {
    const records = expandEventModelRuns([wati()], riskRows, tracks);
    expect(records[0].backendCycloneTrackId).toBe('215');
    expect(records[1].backendCycloneTrackId).toBe('214');
    // two tracks share 2026101812_Wati; the one issued at that time is the advisory
    expect(records[2].backendCycloneTrackId).toBe('210');
  });

  it('feeds the run picker as forecast runs', () => {
    const records = expandEventModelRuns([wati()], riskRows, tracks);
    const runs = listForecastRuns(records, 'CK');
    expect(runs.map(r => r.storm)).toEqual(['Wati', 'Wati', 'Wati']);
    expect(runs.map(r => r.isLatest)).toEqual([true, false, false]);
  });

  it('leaves out a run with no risk rows or no advisory time in its titles', () => {
    const rows = [...riskRows, { id: 5, model_run: 12, title: 'no stamp here' }];
    const event = { ...wati(), backendModelRunIds: ['11', '4', '9', '12', '99'] };
    expect(expandEventModelRuns([event], rows, tracks).map(r => r.forecastRunId)).toEqual([
      '4',
      '11',
      '9',
    ]);
  });

  it('returns the Event unchanged with fewer than two placeable runs', () => {
    const one = { ...wati(), backendModelRunIds: ['11'] };
    expect(expandEventModelRuns([one], riskRows, tracks)).toEqual([one]);
    const unplaceable = [{ id: 1, model_run: 11, title: 'no stamp' }, riskRows[2]];
    expect(expandEventModelRuns([wati()], unplaceable, tracks)).toEqual([wati()]);
  });

  it('does not touch events that are not forecasts or already come split', () => {
    const observed = { ...wati(), isForecast: false };
    expect(expandEventModelRuns([observed], riskRows, tracks)).toEqual([observed]);
    const split = { ...wati(), forecastRunId: '11' };
    expect(expandEventModelRuns([split], riskRows, tracks)).toEqual([split]);
  });
});

describe('attachModelRunDetails (shared API: the event lists run ids, each run its data)', () => {
  // Shapes as event/7/, event/5/ and model_run/{id}/ return them
  const wati = {
    id: 7,
    title: 'Tropical Cyclone Wati',
    event_datetime: '2026-10-19T12:00:00Z',
    event_type: 1,
    event_type_name: 'Tropical Cyclone - REF',
    country: 3,
    citizen_sciences: [],
    model_runs: [11, 10],
  };
  const gita = {
    id: 5,
    title: 'Tropical Cyclpone Gita Samoa',
    event_datetime: '2018-02-07T06:00:00Z',
    event_type: 3,
    event_type_name: 'Tropical Cyclone - PDIE',
    country: 5,
    citizen_sciences: [],
    model_runs: [13],
  };
  const runs = new Map<string, Record<string, unknown>>([
    [
      '10',
      {
        id: 10,
        model_run_time: '2026-10-19T00:00:00Z',
        model_run_completed: true,
        tc_track: 213,
        risks: [101, 102],
      },
    ],
    [
      '11',
      {
        id: 11,
        model_run_time: '2026-10-19T06:00:00Z',
        model_run_completed: true,
        tc_track: 214,
        risks: [112, 113],
      },
    ],
    [
      '13',
      {
        id: 13,
        model_run_time: '2018-02-07T06:00:00Z',
        model_run_completed: true,
        tc_track: 41,
        risks: [35, 36],
      },
    ],
  ]);
  const tracks = [{ id: 214, cyclone_name: '2026101906_Wati' }];

  it('tells a shared-API event row from ours, which lists its risks', () => {
    expect(isRunOnlyEventRow(wati)).toBe(true);
    expect(isRunOnlyEventRow({ ...wati, risks: [] })).toBe(false);
  });

  it('gives an observed storm its run’s rows and track, with no advisories', () => {
    const [record] = normalizePartnerEventRecords('WS', attachModelRunDetails(gita, runs, []));
    expect(record.isForecast).toBe(false);
    expect(record.backendRiskIds).toEqual(['35', '36']);
    expect(record.backendCycloneTrackId).toBe('41');
    expect(record.forecastRunId).toBeUndefined();
  });

  it('makes one record per forecast run, newest first, each with its own rows and track', () => {
    const records = normalizePartnerEventRecords('CK', attachModelRunDetails(wati, runs, tracks));
    expect(records.map(r => [r.id, r.forecastRunId, r.backendCycloneTrackId])).toEqual([
      ['7', '11', '214'],
      ['7-run-10', '10', '213'],
    ]);
    expect(records[0].backendRiskIds).toEqual(['112', '113']);
    expect(records[0].trackIssuedTime).toBe('2026-10-19T06:00:00Z');
  });

  it('names an advisory by its track, else by its time and the storm', () => {
    const records = normalizePartnerEventRecords('CK', attachModelRunDetails(wati, runs, tracks));
    expect(records.map(r => r.cycloneName)).toEqual(['2026101906_Wati', '2026101900_Wati']);
  });

  it('leaves the row alone when its runs could not be read', () => {
    expect(attachModelRunDetails(gita, new Map(), [])).toBe(gita);
  });
});

describe('prepareEventRows', () => {
  const types = [
    { id: 1, event_name: 'Tropical Cyclone - REF' },
    { id: 3, event_name: 'Tropical Cyclone - PDIE' },
  ];
  const details: Record<string, Record<string, unknown>> = {
    'run/13/': { id: 13, model_run_time: '2018-02-07T06:00:00Z', tc_track: 41, risks: [35] },
    'track/41/': { id: 41, cyclone_name: 'Tropical cyclone Gita track' },
  };
  const read = jest.fn(async (url: string) => details[url] ?? null);
  const urls = { modelRun: 'run/', cycloneTrack: 'track/' };

  beforeEach(() => read.mockClear());

  it('reads the shared API’s runs and missing tracks, and names the types', async () => {
    const gita = { id: 5, title: 'Gita', event_type: 3, country: 5, model_runs: [13] };
    const out = await prepareEventRows([gita], [], async () => types, read, urls);
    expect(out.runOnly).toBe(true);
    expect(read.mock.calls.map(([url]) => url)).toEqual(['run/13/', 'track/41/']);
    expect(out.trackRows.map(t => t.id)).toEqual([41]);
    expect(out.eventRows[0]).toMatchObject({
      risks: ['35'],
      cyclone_track: 41,
      event_type_name: 'Tropical Cyclone - PDIE',
    });
  });

  describe('reading many runs', () => {
    const run = (id: number, track: number) => ({
      id,
      model_run_time: `2026-11-18T${String(id % 24).padStart(2, '0')}:00:00Z`,
      tc_track: track,
      risks: [id * 10],
    });

    it('reads a run’s track as soon as the run is read, without waiting for the other runs', async () => {
      const finished: string[] = [];
      // Run 2 is slow, but "slow" is counted in event-loop turns, not milliseconds: a promise chain finishes
      // the same turns however busy the machine is, whereas a 20 ms timer raced the other reads and failed
      // under CPU load (TD-011). If tracks waited for every run, track/101 would start after run/2 ends.
      const turns = async (n: number) => {
        for (let i = 0; i < n; i++) await Promise.resolve();
      };
      const slowRun = async (url: string): Promise<Record<string, unknown> | null> => {
        if (url === 'run/2/') await turns(500);
        finished.push(url);
        const id = Number(url.split('/')[1]);
        return url.startsWith('run/') ? run(id, 100 + id) : { id, cyclone_name: `t${id}` };
      };
      const started: string[] = [];
      const readInOrder = jest.fn(async (url: string) => {
        started.push(url);
        return slowRun(url);
      });
      await prepareEventRows(
        [{ id: 1, title: 'X', event_type: 1, country: 3, model_runs: [1, 2] }],
        [],
        async () => types,
        readInOrder,
        urls
      );
      expect(started.indexOf('track/101/')).toBeGreaterThan(-1);
      expect(started.indexOf('track/101/')).toBeLessThan(finished.indexOf('run/2/') + 1);
      expect(finished.indexOf('track/101/')).toBeLessThan(finished.indexOf('run/2/'));
    });

    it('reads a track shared by several runs once', async () => {
      const readShared = jest.fn(async (url: string) =>
        url.startsWith('run/') ? run(Number(url.split('/')[1]), 7) : { id: 7, cyclone_name: 'one' }
      );
      const out = await prepareEventRows(
        [{ id: 1, title: 'X', event_type: 1, country: 3, model_runs: [1, 2, 3] }],
        [],
        async () => types,
        readShared,
        urls
      );
      expect(readShared.mock.calls.filter(([url]) => url === 'track/7/')).toHaveLength(1);
      expect(out.trackRows.map(t => t.id)).toEqual([7]);
    });

    it('does not read a track the track list already has', async () => {
      const readKnown = jest.fn(async (url: string) =>
        url.startsWith('run/') ? run(Number(url.split('/')[1]), 7) : null
      );
      const out = await prepareEventRows(
        [{ id: 1, title: 'X', event_type: 1, country: 3, model_runs: [1] }],
        [{ id: 7, cyclone_name: 'listed' }],
        async () => types,
        readKnown,
        urls
      );
      expect(readKnown.mock.calls.map(([url]) => url)).toEqual(['run/1/']);
      expect(out.trackRows.map(t => t.id)).toEqual([7]);
    });

    it('returns the extra tracks in run order, whichever finished first', async () => {
      const readOrder = jest.fn(
        (url: string) =>
          new Promise<Record<string, unknown> | null>(resolve => {
            const id = Number(url.split('/')[1]);
            // Run 1's track is the slowest to arrive
            setTimeout(
              () => resolve(url.startsWith('run/') ? run(id, 100 + id) : { id, cyclone_name: 't' }),
              url === 'track/101/' ? 15 : 0
            );
          })
      );
      const out = await prepareEventRows(
        [{ id: 1, title: 'X', event_type: 1, country: 3, model_runs: [1, 2, 3] }],
        [],
        async () => types,
        readOrder,
        urls
      );
      expect(out.trackRows.map(t => t.id)).toEqual([101, 102, 103]);
    });
  });

  it('reads nothing for our API, whose events list their own risks', async () => {
    const ours = {
      id: 10,
      title: 'Wati',
      risks: [1],
      model_run: 14,
      event_type_name: 'Tropical Cyclone',
    };
    const loadTypes = jest.fn(async () => types);
    const out = await prepareEventRows([ours], [], loadTypes, read, urls);
    expect(out.runOnly).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(loadTypes).not.toHaveBeenCalled();
    expect(out.eventRows).toEqual([ours]);
  });
});

describe('placeholder events', () => {
  // As our API serves the six empty Cook Islands events on Meena's track
  const placeholder = {
    id: 9,
    title: '',
    event_datetime: null,
    cyclone_track: 6,
    risks: [],
    hazards: [8],
    model_run: null,
    forecast_runs: [],
  };

  it('drops an event with no title, date, risks or runs', () => {
    expect(normalizePartnerEventRecords('CK', placeholder)).toEqual([]);
  });

  it('keeps an untitled event that has its own risks', () => {
    expect(normalizePartnerEventRecords('CK', { ...placeholder, id: 3, risks: [28] })).toHaveLength(
      1
    );
  });
});
