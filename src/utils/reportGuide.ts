/**
 * The words that let a PDF report stand on its own for someone who never opened the dashboard (TC18): what
 * kind of report it is, what it leaves out, the terms it uses, and who to ask. Shared by the forecast brief
 * and the post-disaster assessment so the two never explain the same thing differently.
 */

export type ReportKind = 'forecast' | 'assessment';

/** Who to ask about a country's reports, from config/countries/<country>.json `report.contact` */
export interface ReportContact {
  name: string;
  organisation?: string;
  email?: string;
  phone?: string;
}

export interface ReportGuide {
  /** "What this report is", two or three plain sentences */
  purpose: string[];
  notIncluded: string[];
  glossary: ReadonlyArray<{ term: string; meaning: string }>;
  contact: string;
}

const NOT_INCLUDED: Record<ReportKind, readonly string[]> = {
  forecast: [
    'Storm surge, waves and swell.',
    'Heavy rain, river flooding and landslides. The floodplain column marks where flooding is possible, not that it is forecast.',
    'Damage, losses, injuries or deaths: this report counts what is exposed to forecast winds, not what will be damaged.',
    'How prepared or vulnerable people and buildings are.',
  ],
  assessment: [
    'Hazards the model run did not include.',
    'Assets that are not in the exposure data, such as some crops, household contents and parts of the infrastructure.',
    'Indirect losses such as lost income, business interruption and the cost of recovery.',
    'Injuries, deaths, displacement and humanitarian needs.',
    'Damage confirmed in the field: every figure here is a model estimate.',
  ],
};

const GLOSSARY: ReadonlyArray<{ term: string; meaning: string; kinds: readonly ReportKind[] }> = [
  {
    term: 'Advisory',
    meaning:
      'A tropical cyclone forecast issued by a meteorological agency, usually every 6 hours while a storm is active. Each advisory has its own forecast track.',
    kinds: ['forecast'],
  },
  {
    term: 'RSMC Nadi',
    meaning:
      'The Regional Specialised Meteorological Centre in Nadi, Fiji, which issues tropical cyclone advisories for the South-West Pacific. A national meteorological service may issue its own.',
    kinds: ['forecast', 'assessment'],
  },
  {
    term: 'Forecast track',
    meaning:
      'Where the storm centre is expected to go, with its expected strength. The real path can differ.',
    kinds: ['forecast'],
  },
  {
    term: 'Final track',
    meaning:
      'The path the storm actually took, as analysed after the event. The assessment is modelled on it.',
    kinds: ['assessment'],
  },
  {
    term: 'Exposure',
    meaning:
      'People, buildings and facilities in the area a hazard reaches. Exposed does not mean harmed.',
    kinds: ['forecast', 'assessment'],
  },
  {
    term: 'Rapid Exposure Forecast (REF)',
    meaning:
      'The forecast product in this dashboard: who and what lies under each band of forecast wind for one advisory.',
    kinds: ['forecast'],
  },
  {
    term: 'Response priority',
    meaning:
      'A Red, Amber or Green reading for each area from fixed rules on the forecast exposure. Preliminary: it supports decisions and does not declare an emergency.',
    kinds: ['forecast'],
  },
  {
    term: 'Post-disaster assessment',
    meaning:
      'Modelled damage and economic loss after an event, from the storm’s final track and the hazard it caused.',
    kinds: ['assessment'],
  },
  {
    term: 'Modelled damage',
    meaning:
      'Damage a computer model estimates from the hazard and the type of building. It is not counted on the ground.',
    kinds: ['assessment'],
  },
  {
    term: 'Economic loss',
    meaning:
      'The modelled cost of repairing or replacing damaged assets, in the currency shown, at the price year shown.',
    kinds: ['assessment'],
  },
  {
    term: 'Price year',
    meaning:
      'The year whose prices the money figures use. Figures from different years are not directly comparable.',
    kinds: ['forecast', 'assessment'],
  },
];

export function contactLine(
  contact: ReportContact | null | undefined,
  countryName: string
): string {
  if (!contact) {
    return `No contact has been set for ${countryName} yet. Ask the person or office that shared this report.`;
  }
  const reach = [contact.email, contact.phone].filter(Boolean).join(' · ');
  return [contact.name, contact.organisation, reach].filter(Boolean).join(', ');
}

export function reportGuide(input: {
  kind: ReportKind;
  countryName: string;
  eventName: string;
  /** Who issued the track the run used, when known (RSMC Nadi, a national met service) */
  trackAgency?: string | null;
  contact?: ReportContact | null;
}): ReportGuide {
  const agency = input.trackAgency
    ? `The storm track was issued by ${input.trackAgency}.`
    : 'The agency that issued the storm track is not recorded in the data.';
  const purpose =
    input.kind === 'forecast'
      ? [
          `A Rapid Exposure Forecast for ${input.eventName} in ${input.countryName}: who and what lies under the winds forecast in one advisory. It is a planning signal before landfall, not a damage estimate.`,
          agency,
          'Forecasts change with each advisory. Use the latest one.',
        ]
      : [
          `A post-disaster assessment of ${input.eventName} in ${input.countryName}: the damage and economic loss a model estimates from the storm’s track and the hazard it caused.`,
          agency,
          'The figures are estimates to guide where to look first. They are not a field damage assessment.',
        ];
  return {
    purpose,
    notIncluded: [...NOT_INCLUDED[input.kind]],
    glossary: GLOSSARY.filter(entry => entry.kinds.includes(input.kind)).map(
      ({ term, meaning }) => ({ term, meaning })
    ),
    contact: contactLine(input.contact, input.countryName),
  };
}
