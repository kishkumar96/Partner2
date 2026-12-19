# Translations (TC11)

On-screen text can be shown in a country's own languages. English is the source and the fallback: any text
not yet translated shows in English, so a partial translation never leaves a blank.

## How it works

- `src/i18n/messages.ts` holds one dictionary per language, keyed like `summary.title`. `en` is complete;
  other languages may have only some keys.
- A country offers a language by listing it in `config/countries/<slug>.json` as `"languages": ["fr"]`,
  then `npm run config:generate`. English is always offered.
- Tools → "Language: Français" switches; the choice is kept while moving between countries that offer it,
  and the page's `lang` attribute follows.
- In code: `const t = useT();` then `t('summary.title')` in components, or `t(...)` from `@/i18n` elsewhere.

## What is translated so far

The mode switch, the header buttons (Filters, Data, Impact, Context, Export, Tools), the summary panel's
headings and key figures, the forecast panel's title, its Summary/Details switch and table tabs, and the Map
Controls heading. For a single label in JSX use `<T k="…" />` (`src/i18n/T.tsx`). Everything else is still English text in the components; move it into `messages.ts` a screen at a
time, starting with what country staff use most.

## Languages

| Country | Offered | Status |
|---|---|---|
| Vanuatu | French | Draft, written by the team, not yet checked by a native speaker; the menu says "draft" |
| Vanuatu | Bislama | Not started: needs a translator |
| Samoa | Samoan | Not started: needs a translator |
| Tonga | Tongan | Not started: needs a translator |
| Cook Islands | Cook Islands Māori | Not started: needs a translator |

When a native speaker has checked a language, set its `reviewed` field in `messages.ts` (who and when); the
"draft" mark then goes away.

## Open

Which languages each country wants, and who translates and checks the text (the task's open question).
