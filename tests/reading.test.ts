import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  countWords,
  enhanceArticleHtml,
  estimateReadingMinutes,
  formatReadingTime,
  formatReadingTimeRu,
  shouldShowToc,
  stripDuplicateLeadContent,
  stripHtmlToText,
} from '../src/lib/reading.ts';

describe('reading time', () => {
  it('counts words in HTML', () => {
    assert.equal(countWords('<p>Один два три</p>'), 3);
  });

  it('strips named, decimal, and hex HTML entities', () => {
    assert.equal(stripHtmlToText('&amp; &#123; &#x41; слово'), 'слово');
    assert.equal(countWords('&#x41; &#x41A; один'), 1);
  });

  it('estimates minutes from word count', () => {
    assert.equal(estimateReadingMinutes(50), 1);
    assert.equal(estimateReadingMinutes(400), 2);
  });

  it('formats reading time by locale', () => {
    assert.equal(formatReadingTime('ru', 1), '1 минута чтения');
    assert.equal(formatReadingTime('ru', 2), '2 минуты чтения');
    assert.equal(formatReadingTime('ru', 5), '5 минут чтения');
    assert.equal(formatReadingTime('ru', 21), '21 минута чтения');
    assert.equal(formatReadingTimeRu(5), '5 минут чтения');
  });
});

describe('enhanceArticleHtml', () => {
  it('injects ids and builds TOC from h2/h3', () => {
    const { html, headings } = enhanceArticleHtml(`
      <p>Вступление</p>
      <h2>Первый раздел</h2>
      <p>Текст</p>
      <h3>Подраздел</h3>
      <h2>Второй раздел</h2>
    `);

    assert.equal(headings.length, 3);
    assert.equal(headings[0].level, 2);
    assert.equal(headings[1].level, 3);
    assert.match(html, new RegExp(`id="${headings[0].id}"`));
    assert.equal(shouldShowToc(headings), true);
  });

  it('keeps ids unique for repeated titles', () => {
    const { headings } = enhanceArticleHtml('<h2>Тема</h2><h2>Тема</h2>');
    assert.notEqual(headings[0].id, headings[1].id);
  });

  it('hides TOC for a single heading', () => {
    const { headings } = enhanceArticleHtml('<h2>Один</h2><p>Текст</p>');
    assert.equal(shouldShowToc(headings), false);
  });

  it('does not inject undefined into attribute-less headings', () => {
    const { html, headings } = enhanceArticleHtml('<h2>Без атрибутов</h2>');
    assert.equal(html.includes('undefined'), false);
    assert.match(html, new RegExp(`<h2 id="${headings[0].id}">Без атрибутов</h2>`));
  });
});

describe('stripDuplicateLeadContent', () => {
  it('removes leading h1 that matches the title despite quote differences', () => {
    const html = stripDuplicateLeadContent(
      '<h1>Программа "Тушите свет"</h1><p>Текст</p>',
      "Программа 'Тушите свет'"
    );
    assert.equal(html, '<p>Текст</p>');
  });

  it('also drops a matching italic subtitle lead', () => {
    const html = stripDuplicateLeadContent(
      '<h1>ДИАГНОЗ</h1><p><em>Подробности</em></p><p>Тело</p>',
      'ДИАГНОЗ',
      'Подробности'
    );
    assert.equal(html, '<p>Тело</p>');
  });

  it('keeps a different leading heading', () => {
    const html = stripDuplicateLeadContent(
      '<h1>Другой заголовок</h1><p>Текст</p>',
      'Основной заголовок'
    );
    assert.match(html, /^<h1>Другой заголовок<\/h1>/);
  });

  it('tolerates undefined and null subtitle without throwing', () => {
    assert.equal(stripDuplicateLeadContent('<h1>T</h1><p>x</p>', 'T', undefined), '<p>x</p>');
    assert.equal(stripDuplicateLeadContent('<h1>T</h1><p>x</p>', 'T', null), '<p>x</p>');
  });
});
