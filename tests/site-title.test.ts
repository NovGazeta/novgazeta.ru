import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Pure join helper duplicated for unit scope without astro:env —
// mirrors formatPageTitle(locale, ...) after resolve getSiteName(locale).
function formatPageTitle(site: string, ...parts: Array<string | null | undefined>): string {
  const cleaned = parts
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean);
  if (cleaned.length === 0) return site;
  if (cleaned[cleaned.length - 1] === site) return cleaned.join(' — ');
  return [...cleaned, site].join(' — ');
}

describe('formatPageTitle', () => {
  it('appends brand once', () => {
    assert.equal(formatPageTitle('Вестник Astro', 'О проекте'), 'О проекте — Вестник Astro');
    assert.equal(
      formatPageTitle('Вестник Astro', 'О проекте', 'Вестник Astro'),
      'О проекте — Вестник Astro'
    );
  });

  it('uppercases brand style', () => {
    assert.equal('Вестник Astro'.toLocaleUpperCase('ru-RU'), 'ВЕСТНИК ASTRO');
  });
});
