# Astro Herald (astro-newspaper)

[English](./README.md) ·
[Deutsch](./README.de.md) ·
[Español](./README.es.md) ·
[Français](./README.fr.md) ·
[日本語](./README.ja.md) ·
[한국어](./README.ko.md) ·
[**Português**](./README.pt.md) ·
[Русский](./README.ru.md) ·
[中文](./README.zh-CN.md)

Jornal online construído com [Astro](https://astro.build): artigos, rubricas, tags, autores, arquivo, busca, RSS e sitemap.

## Requisitos

- Node.js `>= 22.23.4`
- yarn ou npm

## Início rápido

```sh
cp .env.example .env.local
npm install
npm run dev
```

Servidor de desenvolvimento: `http://localhost:4444`

Modo em segundo plano:

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## Fonte de dados (`PUBLIC_DATA_SOURCE`)

| Value      | Description |
| ---------- | ----------- |
| `markdown` | Ficheiros `.md` locais (`PRIVATE_MARKDOWN_ARTICLES_DIR`, ou por idioma `markdownArticlesDir` — ex.: `src/content/{en,ru}/articles`) |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase (PostgREST) |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1 (API HTTP de consultas) |

Nomenclatura de env: `PUBLIC_*` para valores seguros no browser, `PRIVATE_*` para segredos. Ver [`.env.example`](.env.example).

O essencial de branding está em `src/config.ts` (preset de locale ativo + `sharedSiteConfig`). Presets: `src/config/presets/ru.ts` (predefinição — locale único RU, URLs sem prefixo como `/archive`) e `src/config/presets/bilingual.ts` (exemplo EN+RU com `/[locale]/…`). Alterne mudando o import em `src/config.ts`. Navegação por locale, strings de UI, pastas markdown e texto de páginas estáticas (`about` / `support`) ficam em `src/config/locales/{code}.ts`. Com um único locale, o seletor de idioma fica oculto e as URLs públicas omitem o segmento de idioma (`/ru/archive` → 301 `/archive`). Com vários locales, o idioma da UI fica em `localStorage` (`astronews-locale`); as páginas são servidas como `/[locale]/…`. A URL canónica do site vem de `PUBLIC_SITE_URL`, com `fallbackSiteUrl` em `sharedSiteConfig` quando o env não está definido. Links de fonte do artigo: `PUBLIC_SHOW_ARTICLE_SOURCE` (sobrepõe `sharedSiteConfig.showArticleSource`). Segredos DB/R2: `.env.example` e `env.schema` em `astro.config.ts`. Versão do Node: `.nvmrc` / `package.json#engines`.

Fontes: subsets `@fontsource` apenas para cyrillic / cyrillic-ext / latin. O provider markdown faz cache de artigos pelo mtime do ficheiro. Capas passam por `astro:assets` / Vercel Image. O HTML do artigo é sanitizado na leitura (todos os providers) e antes de `set:html`. Imagem OG de fallback: `public/og-default.jpg` (1200×630).

### Configuração do Supabase

1. Crie um projeto em [Supabase](https://supabase.com).
2. Abra o **SQL Editor**, cole e execute o ficheiro único de bootstrap [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql) (tabelas, FTS, RPCs, RLS, reload da cache de schema). Reexecute com segurança em projetos antigos para adicionar/preencher `articles.year` do arquivo.
3. **Projetos existentes (escala para 100k+ artigos):** execute também uma vez [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql) — adiciona `month` / `ym` / `reading_minutes` / `search_meta` desnormalizados, reconstrói `search_vector` truncado (inclui `search_meta`), índices compostos de feed/arquivo e atualiza `search_articles` / `get_archive_years`. Em corpus grande pode demorar alguns minutos. Depois rode de novo a migração de conteúdo para os upserts manterem os campos atualizados.
4. Env da app (`PUBLIC_DATA_SOURCE=supabase`):
   - `PRIVATE_SUPABASE_URL` — URL do projeto
   - `PRIVATE_SUPABASE_KEY` — chave **anon / publishable** (somente leitura via RLS)
5. Env para migração de conteúdo:
   - defina `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → `service_role`); contorna RLS em upserts
   - nunca coloque `service_role` no cliente nem faça commit no git
   - só `PRIVATE_SUPABASE_KEY` não basta para migrate após RLS

Esse ficheiro é a fonte de verdade SQL do Supabase: `search_vector` truncado + GIN/`btree_gin`, `search_articles`, `get_authors_paginated`, `get_archive_years`, índices trigram e RLS só SELECT para `anon` / `authenticated`. Para Postgres self-hosted use [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql) (mesma estratégia FTS/índices; o provider pesquisa com `websearch_to_tsquery`, não `ILIKE`).

### Configuração do Cloudflare D1

Funciona no runtime Astro/Vercel SSR atual via **API HTTP de consultas** do D1 (mesmo esquema SQLite que Turso).

1. Crie uma base D1 no [Cloudflare dashboard](https://dash.cloudflare.com/) (ou `npx wrangler d1 create masthead-news`).
2. Aplique o schema: [`scripts/schema.d1.sql`](scripts/schema.d1.sql) (inclui FTS5 para busca e `articles.year` para o arquivo).
   Bases existentes sem FTS: execute também [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)
   (apenas DDL/triggers — depois `npm run migrate` preenche `articles_fts` em lotes pequenos;
   um único `INSERT…SELECT` sobre um corpus grande atinge o limite de CPU do D1).
   Bases existentes sem `articles.year`: execute [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql)
   (apenas DDL/índices — o arquivo usa fallback de `published_at`; upserts gravam `year`.
   Backfill em lotes: `npm run backfill:year` — um único `UPDATE`
   sobre um corpus grande atinge limites de CPU / overload do D1).
   Bases existentes que precisem de `month` / `ym` / `reading_minutes` / `search_meta`: execute
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql)
   (apenas DDL — depois `npm run migrate` preenche valores no upsert; reaplique
   [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql) para os triggers FTS anexarem `search_meta`).

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. Env (`PUBLIC_DATA_SOURCE=d1`):
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID` (ou reutilize `PRIVATE_R2_ACCOUNT_ID`)
   - `PRIVATE_D1_DATABASE_ID` — UUID da base
   - `PRIVATE_D1_API_TOKEN` — token com **D1 Read** + **D1 Write**
4. Migrar conteúdo: `PUBLIC_DATA_SOURCE=d1 npm run migrate`

Nota: a API REST pública do D1 tem rate limit e destina-se a uso da app/admin. Para QPS muito alto, use o adapter Cloudflare com binding D1 nativo ou um proxy Worker à frente do D1.

### Migração de conteúdo

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year
npm run backfill:year:env
```

### Upload de mídia (Cloudflare R2 ou Supabase Storage S3)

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

As URLs de media do site usam `PUBLIC_MEDIA_BASE_URL` (CDN R2 ou URL pública do bucket Supabase). Deixe vazio para servir de `public/` na raiz do site (`public/_assets/…` → `/_assets/…`).

## Comandos úteis

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | Build de produção |
| `npm run preview`       | Pré-visualização local |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | Testes unitários (`tests/*.test.ts`) |
| `npm run test:postgres` | Testes do provider Postgres |

CI (ramo `vercel`): lint → format → `astro check` → testes unitários → deploy. Node de `.nvmrc`.

## llms.txt (`/llms.txt`)

Visão geral do site para agentes de IA conforme a proposta [llms.txt](https://llmstxt.org/) v2.1: H1 + resumo, `Base URL:`, orientação **when to use** e listas de links curadas (páginas principais, RSS / Search for Agents / sitemap, artigos recentes). As páginas HTML também anunciam `<link rel="describedby" href="/llms.txt" />`.

Implementação: [`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts).

## Negociação Markdown (`Accept: text/markdown`)

Rotas de documento (início, artigos, about/support, taxonomia, arquivo, 404) respeitam [Accept: text/markdown](https://acceptmarkdown.com/): a mesma URL devolve Markdown com `Content-Type: text/markdown; charset=utf-8` e `Vary: Accept`. Os browsers continuam a receber HTML. Accept apenas não suportado → `406`.

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

Implementação: [`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts).

## Search for Agents (`/.well-known/search`)

Análogo self-hosted de [Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/): agentes de IA podem descobrir uma API de busca no site e obter passagens relevantes de artigos em **Markdown** (não uma resposta gerada por IA).

**Discovery** — cada página HTML inclui:

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

(`PUBLIC_SITE_URL` / `fallbackSiteUrl` é usado na URL do endpoint.)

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

**Response** — `200` `text/markdown; charset=utf-8` com `Accept-Query: text/plain, application/json`:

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
| Empty `q` | Markdown de uso / ajuda |
| No matches | `No results found.` |
| Hits | Até **10** passagens, scores ≥ **0.4** |

Implementação: [`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts). A busca usa o provider ativo `PUBLIC_DATA_SOURCE` (`searchArticles`) com ranking lexical. Ao contrário do AI Search alojado da Cloudflare, não há job separado de crawl/index nem busca vetorial híbrida.

## Rotas

**Locale único (preset RU predefinido)** — URLs públicas sem segmento de idioma:

- `/`, `/page/N` — feed da home
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- Aliases com prefixo (`/ru/...`) fazem 301 para o caminho sem prefixo

**Vários locales (preset bilingual)** — `/{locale}/…`:

- `/` redireciona suavemente para `/[locale]` (Accept-Language / preferência guardada)
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- URLs de secção sem prefixo redirecionam para a forma com prefixo

Também: `/sitemap.xml`, `/robots.txt`, `/llms.txt` (visão geral [llms.txt](https://llmstxt.org/) v2.1 para agentes), `/.well-known/search` (Search for Agents — passagens Markdown para `?q=`)

## Deploy

Adapter `@astrojs/vercel`, cabeçalhos de cache em `vercel.json`.