# Astro Herald (astro-newspaper)

[**English**](./README.md) ·
[Deutsch](./README.de.md) ·
[Español](./README.es.md) ·
[Français](./README.fr.md) ·
[日本語](./README.ja.md) ·
[한국어](./README.ko.md) ·
[Português](./README.pt.md) ·
[Русский](./README.ru.md) ·
[中文](./README.zh-CN.md)

Online newspaper built with [Astro](https://astro.build): articles, rubrics, tags, authors, archive, search, RSS, and sitemap.

## Requirements

- Node.js `>= 22.23.4`
- yarn or npm

## Quick start

```sh
cp .env.example .env.local
npm install
npm run dev
```

Dev server: `http://localhost:4444`

Background mode:

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## Data source (`PUBLIC_DATA_SOURCE`)

| Value      | Description |
| ---------- | ----------- |
| `markdown` | Local `.md` files (`PRIVATE_MARKDOWN_ARTICLES_DIR`, else per-locale `markdownArticlesDir` — e.g. `src/content/{en,ru}/articles`) |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase (PostgREST) |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1 (HTTP query API) |

Env naming: `PUBLIC_*` for browser-safe values, `PRIVATE_*` for secrets. See [`.env.example`](.env.example).

Branding essentials live in `src/config.ts` (active locale preset + `sharedSiteConfig`). Presets: `src/config/presets/ru.ts` (default — single RU locale, prefixless URLs like `/archive`) and `src/config/presets/bilingual.ts` (EN+RU example with `/[locale]/…`). Switch by changing the import in `src/config.ts`. Per-locale nav, UI strings, markdown dirs and static page copy (`about` / `support`) live in `src/config/locales/{code}.ts`. With a single locale, the language switcher is hidden and public URLs omit the language segment (`/ru/archive` → 301 `/archive`). With multiple locales, the UI language is stored in `localStorage` (`astronews-locale`); pages are served as `/[locale]/…`. Canonical site URL comes from `PUBLIC_SITE_URL`, with `fallbackSiteUrl` in `sharedSiteConfig` when the env value is unset. Article source links: `PUBLIC_SHOW_ARTICLE_SOURCE` (overrides `sharedSiteConfig.showArticleSource`). DB/R2 secrets: `.env.example` and `env.schema` in `astro.config.ts`. Node version: `.nvmrc` / `package.json#engines`.

Fonts: `@fontsource` subsets for cyrillic / cyrillic-ext / latin only. The markdown provider caches articles by file mtime. Covers go through `astro:assets` / Vercel Image. Article HTML is sanitized on read (all providers) and before `set:html`. Fallback OG image: `public/og-default.jpg` (1200×630).

### Supabase setup

1. Create a project in [Supabase](https://supabase.com).
2. Open **SQL Editor**, paste and run the single bootstrap file [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql) (tables, FTS, RPCs, RLS, schema-cache reload). Re-run safely on older projects to add/backfill `articles.year` for archive listings.
3. **Existing projects (scale upgrade for 100k+ articles):** also run [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql) once — adds denormalized `month` / `ym` / `reading_minutes` / `search_meta`, rebuilds truncated `search_vector` (includes `search_meta`), composite feed/archive indexes, and refreshed `search_articles` / `get_archive_years`. Expect several minutes on a large corpus. Then re-run content migrate so upserts keep these fields fresh.
4. Env for the app (`PUBLIC_DATA_SOURCE=supabase`):
   - `PRIVATE_SUPABASE_URL` — project URL
   - `PRIVATE_SUPABASE_KEY` — **anon / publishable** key (read-only via RLS)
5. Env for content migrate:
   - set `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → `service_role`); it bypasses RLS for upserts
   - never put `service_role` in the client or commit it to git
   - `PRIVATE_SUPABASE_KEY` alone is not enough for migrate after RLS

That file is the Supabase SQL source of truth: truncated `search_vector` + GIN/`btree_gin`, `search_articles`, `get_authors_paginated`, `get_archive_years`, trigram indexes, and SELECT-only RLS for `anon` / `authenticated`. For self-hosted Postgres use [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql) (same FTS/index strategy; provider searches via `websearch_to_tsquery`, not `ILIKE`).

### Cloudflare D1 setup

Works from the current Astro/Vercel SSR runtime via the D1 **HTTP query API** (same SQLite schema as Turso).

1. Create a D1 database in the [Cloudflare dashboard](https://dash.cloudflare.com/) (or `npx wrangler d1 create masthead-news`).
2. Apply schema: [`scripts/schema.d1.sql`](scripts/schema.d1.sql) (includes FTS5 for search and `articles.year` for archive listings).
   Existing DBs without FTS: also run [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)
   (DDL/triggers only — then `npm run migrate` backfills `articles_fts` in small batches; a single
   `INSERT…SELECT` over a large corpus hits D1 CPU time limits).
   Existing DBs without `articles.year`: run [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql)
   (DDL/indexes only — archive works via `published_at` fallback; upserts set `year`.
   Paced backfill: `npm run backfill:year` — a single `UPDATE` over a large corpus
   hits D1 CPU / overload limits).
   Existing DBs needing `month` / `ym` / `reading_minutes` / `search_meta`: run
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql)
   (DDL only — then `npm run migrate` fills values on upsert; re-apply
   [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql) so FTS triggers append `search_meta`).

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. Env (`PUBLIC_DATA_SOURCE=d1`):
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID` (or reuse `PRIVATE_R2_ACCOUNT_ID`)
   - `PRIVATE_D1_DATABASE_ID` — database UUID
   - `PRIVATE_D1_API_TOKEN` — token with **D1 Read** + **D1 Write**
4. Migrate content: `PUBLIC_DATA_SOURCE=d1 npm run migrate`

Note: the public D1 REST API is rate-limited and meant for app/admin use. For very high QPS, put Astro on the Cloudflare adapter with a native D1 binding, or front D1 with a small Worker proxy.

### Content migration

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year      # paced articles.year backfill (D1/Turso/Postgres)
npm run backfill:year:env
```

### Media upload (Cloudflare R2 or Supabase Storage S3)

Unified script: [`scripts/upload-media.ts`](scripts/upload-media.ts) (`--target=r2|supabase`).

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

Site media URLs use `PUBLIC_MEDIA_BASE_URL` (R2 CDN or Supabase public bucket URL). Leave it empty to serve assets from `public/` at the site root (`public/_assets/…` → `/_assets/…`).

## Useful commands

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | Production build |
| `npm run preview`       | Local preview |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | Unit tests (`tests/*.test.ts`) |
| `npm run test:postgres` | Postgres provider tests |

CI (`vercel` branch): lint → format → `astro check` → unit tests → deploy. Node from `.nvmrc`.

## llms.txt (`/llms.txt`)

Site overview for AI agents per the [llms.txt](https://llmstxt.org/) v2.1 proposal: H1 + summary, `Base URL:`, **when to use** guidance, and curated link lists (main pages, RSS / Search for Agents / sitemap, recent articles). HTML pages also advertise `<link rel="describedby" href="/llms.txt" />`.

Implementation: [`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts).

## Markdown negotiation (`Accept: text/markdown`)

Document routes (home, articles, about/support, taxonomy, archive, 404) honor [Accept: text/markdown](https://acceptmarkdown.com/): the same URL returns Markdown with `Content-Type: text/markdown; charset=utf-8` and `Vary: Accept`. Browsers still get HTML. Unsupported-only Accept → `406`.

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

Implementation: [`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts).

## Search for Agents (`/.well-known/search`)

Self-hosted analog of [Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/): AI agents can discover a search API on the site and retrieve relevant article passages as **Markdown** (not an AI-generated answer).

**Discovery** — every HTML page includes:

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

(`PUBLIC_SITE_URL` / `fallbackSiteUrl` is used for the endpoint URL.)

**Query the index**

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

**Response** — `200` `text/markdown; charset=utf-8` with `Accept-Query: text/plain, application/json`:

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
| Empty `q` | Usage / help Markdown |
| No matches | `No results found.` |
| Hits | Up to **10** passages, scores ≥ **0.4** |

Implementation: [`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts). Search uses the active `PUBLIC_DATA_SOURCE` provider (`searchArticles`) with lexical ranking. Unlike Cloudflare’s hosted AI Search, there is no separate crawl/index job or hybrid vector search.

## Routes

**Single locale (default RU preset)** — public URLs without a language segment:

- `/`, `/page/N` — home feed
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- Prefixed aliases (`/ru/...`) 301 to the bare path

**Multiple locales (bilingual preset)** — `/{locale}/…`:

- `/` soft-redirects to `/[locale]` (Accept-Language / stored preference)
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- Bare section URLs redirect to the prefixed form

Also: `/sitemap.xml`, `/robots.txt`, `/llms.txt` ([llms.txt](https://llmstxt.org/) v2.1 overview for agents), `/.well-known/search` (Search for Agents — Markdown passages for `?q=`)

## Deploy

Adapter `@astrojs/vercel`, cache headers in `vercel.json`.
