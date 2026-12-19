/**
 * On-screen text by language (TC11). English is the source and the fallback: a key a language does not have
 * shows in English, so a partial translation never leaves a blank. Add a language by adding a dictionary here
 * and listing it in the country's config (`languages`).
 *
 * Translations need checking by a native speaker before a language is listed for a country. `reviewed`
 * records who checked them; unreviewed languages are shown in the menu as "draft".
 */
export const en = {
  'mode.forecast': 'Forecast',
  'mode.assessment': 'Post-disaster Assessment',
  'mode.scenarios': 'Scenarios',
  'mode.history': 'Historical Events',
  'header.filters': 'Filters',
  'header.data': 'Data',
  'header.impact': 'Impact',
  'header.context': 'Context',
  'summary.title': 'Summary Dashboard',
  'summary.allData': 'ALL DATA',
  'summary.filteredData': 'FILTERED DATA',
  'summary.damage': 'Estimated Direct Economic Damage',
  'summary.population': 'Estimated Affected Population',
  'summary.keyInsights': 'Key Insights',
  'summary.highlights': 'Impact Highlights',
  'forecast.title': 'Exposure Forecast',
  'status.noActiveCyclone': 'No active cyclone',
  'menu.language': 'Language',
  'header.tools': 'Tools',
  'header.export': 'Export',
  'forecast.summary': 'Summary',
  'forecast.details': 'Details',
  'forecast.tabRegions': 'Exposure by {area} ({count} exposed)',
  'forecast.tabWind': 'By forecast wind',
  'forecast.tabDistance': 'By distance from track',
  'map.controls': 'Map Controls',
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Partial<Record<MessageKey, string>>;

/** French: an official language of Vanuatu */
export const fr: Messages = {
  'mode.forecast': 'Prévision',
  'mode.assessment': 'Évaluation post-catastrophe',
  'mode.scenarios': 'Scénarios',
  'mode.history': 'Événements passés',
  'header.filters': 'Filtres',
  'header.data': 'Données',
  'header.impact': 'Impacts',
  'header.context': 'Contexte',
  'summary.title': 'Tableau récapitulatif',
  'summary.allData': 'TOUTES LES DONNÉES',
  'summary.filteredData': 'DONNÉES FILTRÉES',
  'summary.damage': 'Dommages économiques directs estimés',
  'summary.population': 'Population touchée estimée',
  'summary.keyInsights': 'Points clés',
  'summary.highlights': 'Impacts principaux',
  'forecast.title': 'Prévision d’exposition',
  'status.noActiveCyclone': 'Aucun cyclone actif',
  'menu.language': 'Langue',
  'header.tools': 'Outils',
  'header.export': 'Exporter',
  'forecast.summary': 'Résumé',
  'forecast.details': 'Détails',
  'forecast.tabRegions': 'Exposition par zone : {area} ({count} exposées)',
  'forecast.tabWind': 'Par vent prévu',
  'forecast.tabDistance': 'Par distance à la trajectoire',
  'map.controls': 'Contrôles de la carte',
};

export interface LanguageInfo {
  /** Its own name, as shown in the menu */
  name: string;
  messages: Messages;
  /** Who checked the text, or null while it is a draft */
  reviewed: string | null;
}

export const LANGUAGES: Record<string, LanguageInfo> = {
  en: { name: 'English', messages: en, reviewed: 'source text' },
  fr: { name: 'Français', messages: fr, reviewed: null },
};

export type LanguageCode = keyof typeof LANGUAGES;
