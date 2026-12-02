import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toSlug, fromSlug } from '../src/lib/translit';

describe('toSlug и fromSlug', () => {
  it('переводит кириллицу в латинский slug и сохраняет дефисы внутри слов как --', () => {
    assert.equal(toSlug('Иван Иванов'), 'ivan-ivanov');
    assert.equal(toSlug('Салтыков-Щедрин'), 'saltykov--shhedrin');
    assert.equal(toSlug('Отдел городской среды'), 'otdel-gorodskoj-sredy');
  });

  it('корректно обрабатывает знаки препинания и символ №', () => {
    assert.equal(toSlug('«Транспорт и логистика», №1!'), 'transport-i-logistika-xno1');
    assert.equal(fromSlug('transport-i-logistika-xno1', 'first'), 'Транспорт и логистика №1');
    assert.equal(toSlug('Любовь Никитична'), 'ljubovx-nikitichna');
    assert.equal(fromSlug('ljubovx-nikitichna'), 'Любовь Никитична');
  });

  it('восстанавливает слова и составные имена с дефисами без искажения «Иванов»', () => {
    assert.equal(fromSlug('ivan-ivanov'), 'Иван Иванов');
    assert.equal(fromSlug('saltykov--shhedrin'), 'Салтыков-Щедрин');
    assert.equal(fromSlug('otdel-gorodskoj-sredy', 'first'), 'Отдел городской среды');
    assert.equal(fromSlug('otdel-gorodskoj-sredy', 'none'), 'отдел городской среды');
  });

  it('не имеет коллизий между комбинациями букв и токеном для №', () => {
    const alphabet = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'.split('');
    const noSlug = toSlug('№');

    for (const first of alphabet) {
      for (const second of alphabet) {
        const pairSlug = toSlug(`${first}${second}`);
        assert.notEqual(
          pairSlug,
          noSlug,
          `Коллизия токена № ("${noSlug}") с парой букв "${first}${second}" ("${pairSlug}")`
        );
      }

      const singleSlug = toSlug(first);
      assert.notEqual(
        singleSlug,
        noSlug,
        `Коллизия токена № ("${noSlug}") с буквой "${first}" ("${singleSlug}")`
      );
    }

    assert.equal(fromSlug(toSlug('но')), 'Но');
    assert.equal(fromSlug(toSlug('Иван Иванов')), 'Иван Иванов');
  });
});
