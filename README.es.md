# Astro Herald (astro-newspaper)

[English](./README.md) ·
[Deutsch](./README.de.md) ·
[**Español**](./README.es.md) ·
[Français](./README.fr.md) ·
[日本語](./README.ja.md) ·
[한국어](./README.ko.md) ·
[Português](./README.pt.md) ·
[Русский](./README.ru.md) ·
[中文](./README.zh-CN.md)

Periódico en línea con [Astro](https://astro.build): artículos, rúbricas, etiquetas, autores, archivo, búsqueda, RSS y mapa del sitio.

## Requisitos

- Node.js `>= 22.23.4`
- yarn o npm

## Inicio rápido

```sh
cp .env.example .env.local
npm install
npm run dev
```

Servidor de desarrollo: `http://localhost:4444`

Modo en segundo plano:

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## Fuente de datos (`PUBLIC_DATA_SOURCE`)

| Value      | Description |
| ---------- | ----------- |
| `markdown` | Archivos locales `.md` (`PRIVATE_MARKDOWN_ARTICLES_DIR`, si no, directorios por locale `markdownArticlesDir` — p. ej. `src/content/{en,ru}/articles`) |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase (PostgREST) |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1 (HTTP query API) |

Variables de entorno: `PUBLIC_*` para valores seguros en el navegador, `PRIVATE_*` para secretos. Vea [`.env.example`](.env.example).

La identidad y lo esencial están en `src/config.ts` (preset de locale activo + `sharedSiteConfig`). Presets: `src/config/presets/ru.ts` (predeterminado — un solo locale RU, URLs sin prefijo como `/archive`) y `src/config/presets/bilingual.ts` (ejemplo EN+RU con `/[locale]/…`). Cambie el import en `src/config.ts`. Navegación, cadenas de UI, directorios markdown y textos de páginas estáticas (`about` / `support`) por locale en `src/config/locales/{code}.ts`. Con un solo locale, el selector de idioma está oculto y las URLs públicas no llevan segmento de idioma (`/ru/archive` → 301 `/archive`). Con varios locales, el idioma de la UI se guarda en `localStorage` (`astronews-locale`); las páginas se sirven como `/[locale]/…`. La URL canónica del sitio viene de `PUBLIC_SITE_URL`, con `fallbackSiteUrl` en `sharedSiteConfig` si no hay valor en env. Enlaces a la fuente del artículo: `PUBLIC_SHOW_ARTICLE_SOURCE` (anula `sharedSiteConfig.showArticleSource`). Secretos de BD/R2: `.env.example` y `env.schema` en `astro.config.ts`. Versión de Node: `.nvmrc` / `package.json#engines`.

Fuentes: subconjuntos `@fontsource` solo para cyrillic / cyrillic-ext / latin. El proveedor markdown cachea artículos por mtime del archivo. Portadas vía `astro:assets` / Vercel Image. El HTML de artículos se sanitiza al leer (todos los proveedores) y antes de `set:html`. Imagen OG de respaldo: `public/og-default.jpg` (1200×630).

### Configuración de Supabase

1. Cree un proyecto en [Supabase](https://supabase.com).
2. Abra **SQL Editor**, pegue y ejecute el archivo bootstrap único [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql) (tablas, FTS, RPCs, RLS, recarga de schema-cache). Vuelva a ejecutarlo con seguridad en proyectos antiguos para añadir/rellenar `articles.year` del archivo.
3. **Proyectos existentes (escalado para 100k+ artículos):** ejecute también una vez [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql) — añade `month` / `ym` / `reading_minutes` / `search_meta` desnormalizados, reconstruye `search_vector` truncado (incluye `search_meta`), índices compuestos de feed/archivo y actualiza `search_articles` / `get_archive_years`. En un corpus grande puede tardar varios minutos. Luego vuelva a migrar el contenido para que los upserts mantengan esos campos al día.
4. Env para la app (`PUBLIC_DATA_SOURCE=supabase`):
   - `PRIVATE_SUPABASE_URL` — URL del proyecto
   - `PRIVATE_SUPABASE_KEY` — clave **anon / publishable** (solo lectura vía RLS)
5. Env para migrar contenido:
   - defina `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → `service_role`); omite RLS en upserts
   - no ponga `service_role` en el cliente ni en git
   - solo `PRIVATE_SUPABASE_KEY` no basta para migrate tras RLS

Ese archivo es la fuente de verdad SQL de Supabase: `search_vector` truncado + GIN/`btree_gin`, `search_articles`, `get_authors_paginated`, `get_archive_years`, índices trigram y RLS solo SELECT para `anon` / `authenticated`. Para Postgres autoalojado use [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql) (misma estrategia FTS/índices; el proveedor busca con `websearch_to_tsquery`, no `ILIKE`).

### Configuración de Cloudflare D1

Funciona desde el runtime SSR actual de Astro/Vercel mediante la **HTTP query API** de D1 (mismo esquema SQLite que Turso).

1. Cree una base D1 en el [panel de Cloudflare](https://dash.cloudflare.com/) (o `npx wrangler d1 create masthead-news`).
2. Aplique el esquema: [`scripts/schema.d1.sql`](scripts/schema.d1.sql) (incluye FTS5 para búsqueda y `articles.year` para el archivo).
   Bases existentes sin FTS: ejecute también [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)
   (solo DDL/triggers — luego `npm run migrate` rellena `articles_fts` en lotes pequeños;
   un solo `INSERT…SELECT` sobre un corpus grande choca con el límite de CPU de D1).
   Bases existentes sin `articles.year`: ejecute [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql)
   (solo DDL/índices — el archivo usa fallback de `published_at`; los upserts escriben `year`.
   Backfill por lotes: `npm run backfill:year` — un solo `UPDATE`
   sobre un corpus grande choca con límites CPU / overload de D1).
   Bases existentes que necesiten `month` / `ym` / `reading_minutes` / `search_meta`: ejecute
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql)
   (solo DDL — luego `npm run migrate` rellena valores en el upsert; vuelva a aplicar
   [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql) para que los triggers FTS añadan `search_meta`).

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. Env (`PUBLIC_DATA_SOURCE=d1`):
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID` (o reutilice `PRIVATE_R2_ACCOUNT_ID`)
   - `PRIVATE_D1_DATABASE_ID` — UUID de la base
   - `PRIVATE_D1_API_TOKEN` — token con **D1 Read** + **D1 Write**
4. Migrar contenido: `PUBLIC_DATA_SOURCE=d1 npm run migrate`

Nota: la API REST pública de D1 tiene límite de tasa y está pensada para app/admin. Con QPS muy alto, despliegue Astro con el adaptador Cloudflare y binding D1 nativo, o un Worker proxy delante de D1.

### Migración de contenido

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year
npm run backfill:year:env
```

### Subida de medios (Cloudflare R2 o Supabase Storage S3)

Script unificado: [`scripts/upload-media.ts`](scripts/upload-media.ts) (`--target=r2|supabase`).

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

Las URLs de medios usan `PUBLIC_MEDIA_BASE_URL` (CDN R2 o URL pública del bucket Supabase). Déjelo vacío para servir assets desde `public/` en la raíz del sitio (`public/_assets/…` → `/_assets/…`).

## Comandos útiles

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | Build de producción |
| `npm run preview`       | Vista previa local |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | Tests unitarios (`tests/*.test.ts`) |
| `npm run test:postgres` | Tests del proveedor Postgres |

CI (rama `vercel`): lint → format → `astro check` → tests unitarios → deploy. Node desde `.nvmrc`.

## llms.txt (`/llms.txt`)

Resumen del sitio para agentes de IA según la propuesta [llms.txt](https://llmstxt.org/) v2.1: H1 + resumen, `Base URL:`, guía **when to use** y listas de enlaces curadas (páginas principales, RSS / Search for Agents / sitemap, artículos recientes). Las páginas HTML también declaran `<link rel="describedby" href="/llms.txt" />`.

Implementación: [`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts).

## Negociación Markdown (`Accept: text/markdown`)

Las rutas de documento (inicio, artículos, about/support, taxonomía, archivo, 404) respetan [Accept: text/markdown](https://acceptmarkdown.com/): la misma URL devuelve Markdown con `Content-Type: text/markdown; charset=utf-8` y `Vary: Accept`. Los navegadores siguen recibiendo HTML. Solo Accept no soportado → `406`.

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

Implementación: [`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts).

## Search for Agents (`/.well-known/search`)

Análogo autohospedado de [Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/): los agentes de IA pueden descubrir una API de búsqueda en el sitio y obtener pasajes relevantes de artículos en **Markdown** (no una respuesta generada por IA).

**Descubrimiento** — cada página HTML incluye:

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

(Se usa `PUBLIC_SITE_URL` / `fallbackSiteUrl` para la URL del endpoint.)

**Consultar el índice**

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

**Respuesta** — `200` `text/markdown; charset=utf-8` con `Accept-Query: text/plain, application/json`:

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
| Empty `q` | Markdown de uso / ayuda |
| No matches | `No results found.` |
| Hits | Hasta **10** pasajes, puntuaciones ≥ **0.4** |

Implementación: [`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts). La búsqueda usa el proveedor activo `PUBLIC_DATA_SOURCE` (`searchArticles`) con ranking léxico. A diferencia de AI Search alojado en Cloudflare, no hay job de rastreo/índice separado ni búsqueda vectorial híbrida.

## Rutas

**Un solo locale (preset RU por defecto)** — URLs públicas sin segmento de idioma:

- `/`, `/page/N` — feed de inicio
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- Alias con prefijo (`/ru/...`) redirigen 301 a la ruta sin prefijo

**Varios locales (preset bilingüe)** — `/{locale}/…`:

- `/` redirige suavemente a `/[locale]` (Accept-Language / preferencia guardada)
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- URLs de sección sin prefijo redirigen a la forma con prefijo

También: `/sitemap.xml`, `/robots.txt`, `/llms.txt` (resumen [llms.txt](https://llmstxt.org/) v2.1 para agentes), `/.well-known/search` (Search for Agents — pasajes Markdown para `?q=`)

## Despliegue

Adaptador `@astrojs/vercel`, cabeceras de caché en `vercel.json`.