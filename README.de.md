# Astro Herald (astro-newspaper)

[English](./README.md) ·
[**Deutsch**](./README.de.md) ·
[Español](./README.es.md) ·
[Français](./README.fr.md) ·
[日本語](./README.ja.md) ·
[한국어](./README.ko.md) ·
[Português](./README.pt.md) ·
[Русский](./README.ru.md) ·
[中文](./README.zh-CN.md)

Online-Zeitung mit [Astro](https://astro.build): Artikel, Rubriken, Tags, Autoren, Archiv, Suche, RSS und Sitemap.

## Voraussetzungen

- Node.js `>= 22.23.4`
- yarn oder npm

## Schnellstart

```sh
cp .env.example .env.local
npm install
npm run dev
```

Entwicklungsserver: `http://localhost:4444`

Hintergrundmodus:

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## Datenquelle (`PUBLIC_DATA_SOURCE`)

| Value      | Description |
| ---------- | ----------- |
| `markdown` | Lokale `.md`-Dateien (`PRIVATE_MARKDOWN_ARTICLES_DIR`, sonst pro Locale `markdownArticlesDir` — z. B. `src/content/{en,ru}/articles`) |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase (PostgREST) |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1 (HTTP query API) |

Umgebungsvariablen: `PUBLIC_*` für browser-sichere Werte, `PRIVATE_*` für Geheimnisse. Siehe [`.env.example`](.env.example).

Branding und Grundlagen stehen in `src/config.ts` (aktives Locale-Preset + `sharedSiteConfig`). Presets: `src/config/presets/ru.ts` (Standard — eine RU-Locale, URLs ohne Präfix wie `/archive`) und `src/config/presets/bilingual.ts` (EN+RU-Beispiel mit `/[locale]/…`). Wechsel über den Import in `src/config.ts`. Navigation, UI-Texte, Markdown-Verzeichnisse und statische Seiten (`about` / `support`) pro Locale in `src/config/locales/{code}.ts`. Bei einer Locale ist der Sprachumschalter ausgeblendet, öffentliche URLs ohne Sprachsegment (`/ru/archive` → 301 `/archive`). Bei mehreren Locales wird die UI-Sprache in `localStorage` (`astronews-locale`) gespeichert; Seiten unter `/[locale]/…`. Kanonische Site-URL aus `PUBLIC_SITE_URL`, ohne Env-Wert `fallbackSiteUrl` in `sharedSiteConfig`. Artikelquellen-Links: `PUBLIC_SHOW_ARTICLE_SOURCE` (überschreibt `sharedSiteConfig.showArticleSource`). DB/R2-Geheimnisse: `.env.example` und `env.schema` in `astro.config.ts`. Node-Version: `.nvmrc` / `package.json#engines`.

Schriften: `@fontsource`-Subsets nur für cyrillic / cyrillic-ext / latin. Der Markdown-Provider cached Artikel nach Datei-mtime. Cover über `astro:assets` / Vercel Image. Artikel-HTML wird beim Lesen (alle Provider) und vor `set:html` bereinigt. Fallback-OG-Bild: `public/og-default.jpg` (1200×630).

### Supabase einrichten

1. Projekt in [Supabase](https://supabase.com) anlegen.
2. **SQL Editor** öffnen, die Bootstrap-Datei [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql) einfügen und ausführen (Tabellen, FTS, RPCs, RLS, Schema-Cache-Reload). Auf älteren Projekten erneut ausführen, um `articles.year` für Archivlisten hinzuzufügen/nachzufüllen.
3. **Bestehende Projekte (Skalierung für 100k+ Artikel):** einmal zusätzlich [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql) ausführen — fügt denormalisierte `month` / `ym` / `reading_minutes` / `search_meta` hinzu, baut gekürztes `search_vector` (inkl. `search_meta`) neu auf, setzt zusammengesetzte Feed-/Archiv-Indizes und aktualisiert `search_articles` / `get_archive_years`. Bei großem Korpus mehrere Minuten einplanen. Danach Content-Migrate erneut ausführen, damit Upserts die Felder frisch halten.
4. Env für die App (`PUBLIC_DATA_SOURCE=supabase`):
   - `PRIVATE_SUPABASE_URL` — Projekt-URL
   - `PRIVATE_SUPABASE_KEY` — **anon / publishable**-Schlüssel (nur Lesen via RLS)
5. Env für Content-Migrate:
   - `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` setzen (Project Settings → API → `service_role`); umgeht RLS bei Upserts
   - `service_role` nie im Client oder in Git
   - allein `PRIVATE_SUPABASE_KEY` reicht nach RLS nicht für migrate

Diese Datei ist die SQL-Quelle der Wahrheit für Supabase: gekürztes `search_vector` + GIN/`btree_gin`, `search_articles`, `get_authors_paginated`, `get_archive_years`, Trigram-Indizes und SELECT-only RLS für `anon` / `authenticated`. Für selbst gehostetes Postgres [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql) verwenden (gleiche FTS-/Index-Strategie; der Provider sucht mit `websearch_to_tsquery`, nicht `ILIKE`).

### Cloudflare D1 einrichten

Funktioniert aus der aktuellen Astro/Vercel-SSR-Laufzeit über die D1-**HTTP query API** (gleiches SQLite-Schema wie Turso).

1. D1-Datenbank im [Cloudflare-Dashboard](https://dash.cloudflare.com/) anlegen (oder `npx wrangler d1 create masthead-news`).
2. Schema anwenden: [`scripts/schema.d1.sql`](scripts/schema.d1.sql) (inkl. FTS5 für Suche und `articles.year` für Archivlisten).
   Bestehende DBs ohne FTS: zusätzlich [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)
   (nur DDL/Trigger — danach füllt `npm run migrate` `articles_fts` in kleinen Batches;
   ein einzelnes `INSERT…SELECT` über ein großes Korpus trifft D1-CPU-Zeitlimits).
   Bestehende DBs ohne `articles.year`: [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql)
   (nur DDL/Indizes — Archiv nutzt `published_at`-Fallback; Upserts setzen `year`.
   Gestaffelter Backfill: `npm run backfill:year` — ein einzelnes `UPDATE`
   über ein großes Korpus trifft D1-CPU-/Overload-Limits).
   Bestehende DBs, die `month` / `ym` / `reading_minutes` / `search_meta` brauchen:
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql)
   (nur DDL — danach füllt `npm run migrate` die Werte beim Upsert; [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)
   erneut anwenden, damit FTS-Trigger `search_meta` anhängen).

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. Env (`PUBLIC_DATA_SOURCE=d1`):
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID` (oder wieder `PRIVATE_R2_ACCOUNT_ID`)
   - `PRIVATE_D1_DATABASE_ID` — Datenbank-UUID
   - `PRIVATE_D1_API_TOKEN` — Token mit **D1 Read** + **D1 Write**
4. Content migrieren: `PUBLIC_DATA_SOURCE=d1 npm run migrate`

Hinweis: Die öffentliche D1-REST-API ist rate-limitiert und für App/Admin gedacht. Bei sehr hohem QPS Astro mit Cloudflare-Adapter und nativem D1-Binding betreiben oder D1 hinter einem kleinen Worker-Proxy.

### Content-Migration

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year
npm run backfill:year:env
```

### Medien-Upload (Cloudflare R2 oder Supabase Storage S3)

Einheitliches Skript: [`scripts/upload-media.ts`](scripts/upload-media.ts) (`--target=r2|supabase`).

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

Medien-URLs nutzen `PUBLIC_MEDIA_BASE_URL` (R2-CDN oder öffentliche Supabase-Bucket-URL). Leer lassen, um Assets aus `public/` vom Site-Root zu liefern (`public/_assets/…` → `/_assets/…`).

## Nützliche Befehle

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | Production-Build |
| `npm run preview`       | Lokale Vorschau |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | Unit-Tests (`tests/*.test.ts`) |
| `npm run test:postgres` | Postgres-Provider-Tests |

CI (Branch `vercel`): lint → format → `astro check` → Unit-Tests → deploy. Node aus `.nvmrc`.

## llms.txt (`/llms.txt`)

Site-Überblick für KI-Agenten gemäß [llms.txt](https://llmstxt.org/) v2.1: H1 + Zusammenfassung, `Base URL:`, **when to use**-Hinweise und kuratierte Linklisten (Hauptseiten, RSS / Search for Agents / Sitemap, aktuelle Artikel). HTML-Seiten werben zusätzlich mit `<link rel="describedby" href="/llms.txt" />`.

Implementierung: [`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts).

## Markdown-Verhandlung (`Accept: text/markdown`)

Dokument-Routen (Startseite, Artikel, about/support, Taxonomie, Archiv, 404) unterstützen [Accept: text/markdown](https://acceptmarkdown.com/): dieselbe URL liefert Markdown mit `Content-Type: text/markdown; charset=utf-8` und `Vary: Accept`. Browser erhalten weiterhin HTML. Nur nicht unterstütztes Accept → `406`.

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

Implementierung: [`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts).

## Search for Agents (`/.well-known/search`)

Selbst gehostetes Analogon zu [Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/): KI-Agenten können eine Such-API auf der Site finden und relevante Artikelpassagen als **Markdown** abrufen (keine KI-generierte Antwort).

**Discovery** — jede HTML-Seite enthält:

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

(Für die Endpoint-URL wird `PUBLIC_SITE_URL` / `fallbackSiteUrl` verwendet.)

**Index abfragen**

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

**Antwort** — `200` `text/markdown; charset=utf-8` mit `Accept-Query: text/plain, application/json`:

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
| Empty `q` | Nutzungs-/Hilfe-Markdown |
| No matches | `No results found.` |
| Hits | Bis zu **10** Passagen, Scores ≥ **0.4** |

Implementierung: [`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts). Suche nutzt den aktiven `PUBLIC_DATA_SOURCE`-Provider (`searchArticles`) mit lexikalischem Ranking. Anders als Cloudflares gehostete AI Search gibt es keinen separaten Crawl/Index-Job und keine hybride Vektorsuche.

## Routen

**Eine Locale (Standard-RU-Preset)** — öffentliche URLs ohne Sprachsegment:

- `/`, `/page/N` — Start-Feed
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- Präfix-Aliase (`/ru/...`) 301 auf den Pfad ohne Präfix

**Mehrere Locales (bilingualer Preset)** — `/{locale}/…`:

- `/` leitet weich auf `/[locale]` um (Accept-Language / gespeicherte Präferenz)
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- Bare Abschnitts-URLs leiten auf die Form mit Präfix um

Außerdem: `/sitemap.xml`, `/robots.txt`, `/llms.txt` ([llms.txt](https://llmstxt.org/) v2.1-Überblick für Agenten), `/.well-known/search` (Search for Agents — Markdown-Passagen für `?q=`)

## Deploy

Adapter `@astrojs/vercel`, Cache-Header in `vercel.json`.