# Astro Herald (astro-newspaper)

[English](./README.md) ·
[Deutsch](./README.de.md) ·
[Español](./README.es.md) ·
[Français](./README.fr.md) ·
[日本語](./README.ja.md) ·
[한국어](./README.ko.md) ·
[Português](./README.pt.md) ·
[**Русский**](./README.ru.md) ·
[中文](./README.zh-CN.md)

Онлайн-газета на [Astro](https://astro.build): статьи, рубрики, теги, авторы, архив, поиск, RSS и карта сайта.

## Требования

- Node.js `>= 22.23.4`
- yarn или npm

## Быстрый старт

```sh
cp .env.example .env.local
npm install
npm run dev
```

Сервер разработки: `http://localhost:4444`

Фоновый режим:

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## Источник данных (`PUBLIC_DATA_SOURCE`)

| Value      | Description |
| ---------- | ----------- |
| `markdown` | Локальные файлы `.md` (`PRIVATE_MARKDOWN_ARTICLES_DIR`, иначе каталоги по локали `markdownArticlesDir` — например `src/content/{en,ru}/articles`) |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase (PostgREST) |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1 (HTTP query API) |

Именование переменных окружения: `PUBLIC_*` — значения, безопасные для браузера; `PRIVATE_*` — секреты. См. [`.env.example`](.env.example).

Брендинг и базовые настройки — в `src/config.ts` (активный пресет локали + `sharedSiteConfig`). Пресеты: `src/config/presets/ru.ts` (по умолчанию — одна локаль RU, URL без префикса, например `/archive`) и `src/config/presets/bilingual.ts` (пример EN+RU с `/[locale]/…`). Переключение — смена импорта в `src/config.ts`. Навигация, UI-строки, каталоги markdown и тексты статических страниц (`about` / `support`) по локалям — в `src/config/locales/{code}.ts`. При одной локали переключатель языка скрыт, в публичных URL нет сегмента языка (`/ru/archive` → 301 `/archive`). При нескольких локалях язык UI хранится в `localStorage` (`astronews-locale`); страницы отдаются как `/[locale]/…`. Канонический URL сайта — из `PUBLIC_SITE_URL`, при отсутствии в env — `fallbackSiteUrl` в `sharedSiteConfig`. Ссылки на источник статьи: `PUBLIC_SHOW_ARTICLE_SOURCE` (переопределяет `sharedSiteConfig.showArticleSource`). Секреты БД/R2: `.env.example` и `env.schema` в `astro.config.ts`. Версия Node: `.nvmrc` / `package.json#engines`.

Шрифты: подмножества `@fontsource` только для cyrillic / cyrillic-ext / latin. Провайдер markdown кэширует статьи по mtime файла. Обложки — через `astro:assets` / Vercel Image. HTML статей санитизируется при чтении (все провайдеры) и перед `set:html`. Запасное OG-изображение: `public/og-default.jpg` (1200×630).

### Настройка Supabase

1. Создайте проект в [Supabase](https://supabase.com).
2. Откройте **SQL Editor**, вставьте и выполните единый bootstrap-файл [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql) (таблицы, FTS, RPC, RLS, перезагрузка schema-cache). Повторный запуск на старых проектах безопасно добавит/заполнит `articles.year` для архива.
3. **Существующие проекты (масштабирование на 100k+ статей):** один раз выполните также [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql) — добавляет денормализованные `month` / `ym` / `reading_minutes` / `search_meta`, пересобирает усечённый `search_vector` (включая `search_meta`), составные индексы ленты/архива и обновляет `search_articles` / `get_archive_years`. На большом корпусе может занять несколько минут. Затем снова запустите миграцию контента, чтобы upserts поддерживали поля актуальными.
4. Переменные для приложения (`PUBLIC_DATA_SOURCE=supabase`):
   - `PRIVATE_SUPABASE_URL` — URL проекта
   - `PRIVATE_SUPABASE_KEY` — ключ **anon / publishable** (только чтение через RLS)
5. Переменные для миграции контента:
   - задайте `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → `service_role`); обходит RLS при upsert
   - не помещайте `service_role` в клиент и не коммитьте в git
   - одного `PRIVATE_SUPABASE_KEY` недостаточно для migrate после включения RLS

Этот файл — SQL-источник истины для Supabase: усечённый `search_vector` + GIN/`btree_gin`, `search_articles`, `get_authors_paginated`, `get_archive_years`, trigram-индексы и SELECT-only RLS для `anon` / `authenticated`. Для self-hosted Postgres используйте [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql) (та же стратегия FTS/индексов; провайдер ищет через `websearch_to_tsquery`, а не `ILIKE`).

### Настройка Cloudflare D1

Работает из текущего SSR-среды Astro/Vercel через **HTTP query API** D1 (та же схема SQLite, что и у Turso).

1. Создайте базу D1 в [панели Cloudflare](https://dash.cloudflare.com/) (или `npx wrangler d1 create masthead-news`).
2. Примените схему: [`scripts/schema.d1.sql`](scripts/schema.d1.sql) (включая FTS5 для поиска и `articles.year` для архива).
   Для существующих БД без FTS: также выполните [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)
   (только DDL/триггеры — затем `npm run migrate` заполняет `articles_fts` небольшими пачками;
   один `INSERT…SELECT` по большому корпусу упирается в CPU time limit D1).
   Для существующих БД без `articles.year`: выполните [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql)
   (только DDL/индексы — архив работает через fallback на `published_at`; upserts пишут `year`.
   Пошаговый бэкфилл: `npm run backfill:year` — один `UPDATE` по большому корпусу
   упирается в CPU / overload D1).
   Для существующих БД, которым нужны `month` / `ym` / `reading_minutes` / `search_meta`: выполните
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql)
   (только DDL — затем `npm run migrate` заполняет значения при upsert; заново примените
   [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql), чтобы FTS-триггеры дописывали `search_meta`).

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. Переменные (`PUBLIC_DATA_SOURCE=d1`):
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID` (или тот же `PRIVATE_R2_ACCOUNT_ID`)
   - `PRIVATE_D1_DATABASE_ID` — UUID базы
   - `PRIVATE_D1_API_TOKEN` — токен с **D1 Read** + **D1 Write**
4. Миграция контента: `PUBLIC_DATA_SOURCE=d1 npm run migrate`

Примечание: публичный REST API D1 ограничен по rate limit и предназначен для приложения/админки. При очень высоком QPS разверните Astro на адаптере Cloudflare с нативным binding D1 или поставьте перед D1 небольшой Worker-прокси.

### Миграция контента

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year      # пошаговый бэкфилл articles.year (D1/Turso/Postgres)
npm run backfill:year:env
```

### Загрузка медиа (Cloudflare R2 или Supabase Storage S3)

Единый скрипт: [`scripts/upload-media.ts`](scripts/upload-media.ts) (`--target=r2|supabase`).

```sh
# Cloudflare R2 (default)
npm run media:upload:r2
npm run r2:upload

# Supabase Storage (S3 API keys from Dashboard → Storage)
npm run media:upload:supabase
npm run supabase:upload:dry-run

# Shared flags: --dir, --prefix, --env-file, --dry-run, --force
npm run media:upload -- --target=supabase --dir public/_assets --dry-run
```

URL медиа на сайте используют `PUBLIC_MEDIA_BASE_URL` (CDN R2 или публичный URL bucket Supabase). Оставьте пустым, чтобы отдавать ассеты из `public/` с корня сайта (`public/_assets/…` → `/_assets/…`).

## Полезные команды

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | Production-сборка |
| `npm run preview`       | Локальный предпросмотр |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | Юнит-тесты (`tests/*.test.ts`) |
| `npm run test:postgres` | Тесты провайдера Postgres |

CI (ветка `vercel`): lint → format → `astro check` → юнит-тесты → deploy. Node из `.nvmrc`.

## llms.txt (`/llms.txt`)

Обзор сайта для AI-агентов по предложению [llms.txt](https://llmstxt.org/) v2.1: H1 + краткое описание, `Base URL:`, подсказки **when to use** и курируемые списки ссылок (основные страницы, RSS / Search for Agents / sitemap, свежие статьи). HTML-страницы также объявляют `<link rel="describedby" href="/llms.txt" />`.

Реализация: [`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts).

## Согласование Markdown (`Accept: text/markdown`)

Маршруты документов (главная, статьи, about/support, таксономия, архив, 404) поддерживают [Accept: text/markdown](https://acceptmarkdown.com/): по тому же URL отдаётся Markdown с `Content-Type: text/markdown; charset=utf-8` и `Vary: Accept`. Браузеры по-прежнему получают HTML. Только неподдерживаемый Accept → `406`.

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

Реализация: [`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts).

## Search for Agents (`/.well-known/search`)

Самостоятельный аналог [Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/): AI-агенты могут обнаружить поисковый API на сайте и получить релевантные фрагменты статей в виде **Markdown** (не ответ, сгенерированный ИИ).

**Обнаружение** — на каждой HTML-странице:

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

(Для URL endpoint используется `PUBLIC_SITE_URL` / `fallbackSiteUrl`.)

**Запрос к индексу**

```sh
# GET
curl --get "http://localhost:4444/.well-known/search" \
  --data-urlencode "q=транспорт"

# QUERY (RFC 10008) — plain text
curl -X QUERY "http://localhost:4444/.well-known/search" \
  --header "Content-Type: text/plain" \
  --data "транспорт"

# QUERY — JSON body
curl -X QUERY "http://localhost:4444/.well-known/search" \
  --header "Content-Type: application/json" \
  --data '{"q":"транспорт"}'
```

**Ответ** — `200` `text/markdown; charset=utf-8` с `Accept-Query: text/plain, application/json`:

```md
# Search results for: "транспорт"

## https://example.com/articles/2026/11/slug (score: 0.950)

# Title
…
---
```

| Case | Behavior |
| ---- | -------- |
| Missing `q` | `400` — `Missing query parameter: ?q=` |
| Empty `q` | Markdown с подсказкой / справкой |
| No matches | `No results found.` |
| Hits | До **10** фрагментов, score ≥ **0.4** |

Реализация: [`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts). Поиск использует активный провайдер `PUBLIC_DATA_SOURCE` (`searchArticles`) с лексическим ранжированием. В отличие от хостинга Cloudflare AI Search, отдельного job обхода/индексации или гибридного векторного поиска нет.

## Маршруты

**Одна локаль (пресет RU по умолчанию)** — публичные URL без сегмента языка:

- `/`, `/page/N` — лента на главной
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- Алиасы с префиксом (`/ru/...`) отдают 301 на путь без префикса

**Несколько локалей (билингвальный пресет)** — `/{locale}/…`:

- `/` мягко перенаправляет на `/[locale]` (Accept-Language / сохранённое предпочтение)
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- URL разделов без префикса редиректят на форму с префиксом

Также: `/sitemap.xml`, `/robots.txt`, `/llms.txt` (обзор [llms.txt](https://llmstxt.org/) v2.1 для агентов), `/.well-known/search` (Search for Agents — фрагменты Markdown для `?q=`)

## Деплой

Адаптер `@astrojs/vercel`, заголовки кэша в `vercel.json`.