import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { localeCodes } from '../src/config.ts';
import { localeCodes as bilingualCodes } from '../src/config/presets/bilingual.ts';
import {
  fillUiTemplate,
  formatDateLong,
  formatUiPlural,
  getDefaultLocale,
  isMultilingual,
  matchLocale,
  resolveLocale,
  usesLocalePrefix,
} from '../src/lib/i18n.ts';

describe('i18n locale resolution', () => {
  it('uses the first configured locale as default fallback', () => {
    assert.equal(getDefaultLocale(), localeCodes[0]);
    assert.equal(resolveLocale({}), localeCodes[0]);
  });

  it('defaults to a single RU locale without URL prefixes', () => {
    assert.deepEqual([...localeCodes], ['ru']);
    assert.equal(isMultilingual(), false);
    assert.equal(usesLocalePrefix(), false);
  });

  it('keeps the bilingual preset as an en+ru example', () => {
    assert.deepEqual([...bilingualCodes], ['en', 'ru']);
  });

  it('prefers a stored locale when it is configured', () => {
    assert.equal(resolveLocale({ stored: 'ru', browserLanguages: ['en-US'] }), 'ru');
    assert.equal(resolveLocale({ stored: 'de', browserLanguages: ['en-US'] }), 'ru');
  });

  it('matches browser language tags before falling back', () => {
    assert.equal(matchLocale('ru-RU'), 'ru');
    assert.equal(matchLocale('en_GB'), null);
    assert.equal(matchLocale('de-DE'), null);
    assert.equal(resolveLocale({ browserLanguages: ['de-DE', 'ru-RU', 'en-US'] }), 'ru');
  });

  it('formats archive plurals and templates for the active locale', () => {
    assert.equal(formatUiPlural('ru', 'archive.publications', 1), '1 публикация');
    assert.equal(formatUiPlural('ru', 'archive.publications', 3), '3 публикации');
    assert.equal(formatUiPlural('ru', 'archive.publications', 11), '11 публикаций');
    assert.equal(
      fillUiTemplate('ru', 'archive.yearHeading', { year: 2024 }),
      'Архив публикаций: 2024 год'
    );
  });

  it('formats long dates for the active locale', () => {
    const date = new Date(Date.UTC(2024, 2, 15));
    assert.match(formatDateLong('ru', date), /марта/i);
  });
});
