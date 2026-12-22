import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import { languagesFor, t, translate } from '..';
import { en, fr, LANGUAGES } from '../messages';

/** TC11: on-screen text by language, English as the fallback */
describe('translations', () => {
  afterEach(() => useDisplayPrefsStore.getState().setLanguage('en'));

  it('offers each country English first, then the languages its config lists', () => {
    expect(languagesFor('VU')).toEqual(['en', 'fr']);
    expect(languagesFor('WS')).toEqual(['en']);
    expect(languagesFor(null)).toEqual(['en']);
  });

  it('translates, and falls back to English for a key a language lacks', () => {
    expect(translate('fr', 'mode.assessment')).toBe('Post-catastrophe (modélisé)');
    expect(translate('xx', 'mode.assessment')).toBe('Post-disaster (modelled)');
    const partial = { ...LANGUAGES.fr, messages: { 'mode.forecast': 'Prévision' } };
    LANGUAGES.zz = partial;
    try {
      expect(translate('zz', 'summary.title')).toBe(en['summary.title']);
    } finally {
      delete LANGUAGES.zz;
    }
  });

  it('follows the language in the store', () => {
    expect(t('header.filters')).toBe('Filters');
    useDisplayPrefsStore.getState().setLanguage('fr');
    expect(t('header.filters')).toBe('Filtres');
  });

  it('has French for every English key, and marks it a draft until checked', () => {
    expect(Object.keys(fr).sort()).toEqual(Object.keys(en).sort());
    expect(LANGUAGES.fr.reviewed).toBeNull();
  });
});
