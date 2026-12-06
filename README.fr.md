# Astro Herald (astro-newspaper)

[English](./README.md) ·
[Deutsch](./README.de.md) ·
[Español](./README.es.md) ·
[**Français**](./README.fr.md) ·
[日本語](./README.ja.md) ·
[한국어](./README.ko.md) ·
[Português](./README.pt.md) ·
[Русский](./README.ru.md) ·
[中文](./README.zh-CN.md)

Journal en ligne avec [Astro](https://astro.build) : articles, rubriques, tags, auteurs, archives, recherche, RSS et plan du site.

## Prérequis

- Node.js `>= 22.23.4`
- yarn ou npm

## Démarrage rapide

```sh
cp .env.example .env.local
npm install
npm run dev
```

Serveur de dev : `http://localhost:4444`

Mode arrière-plan :

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## Source de données (`PUBLIC_DATA_SOURCE`)

| Value      | Description |
| ---------- | ----------- |
| `markdown` | Fichiers locaux `.md` (`PRIVATE_MARKDOWN_ARTICLES_DIR`, sinon répertoires par locale `markdownArticlesDir` — ex. `src/content/{en,ru}/articles`) |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase (PostgREST) |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1 (HTTP query API) |

Variables d’environnement : `PUBLIC_*` pour les valeurs sûres côté navigateur, `PRIVATE_*` pour les secrets. Voir [`.env.example`](.env.example).

L’identité et l’essentiel sont dans `src/config.ts` (preset de locale actif + `sharedSiteConfig`). Presets : `src/config/presets/ru.ts` (par défaut — une seule locale RU, URLs sans préfixe comme `/archive`) et `src/config/presets/bilingual.ts` (exemple EN+RU avec `/[locale]/…`). Changez l’import dans `src/config.ts`. Navigation, chaînes UI, répertoires markdown et textes des pages statiques (`about` / `support`) par locale dans `src/config/locales/{code}.ts`. Avec une seule locale, le sélecteur de langue est masqué et les URLs publiques n’ont pas de segment de langue (`/ru/archive` → 301 `/archive`). Avec plusieurs locales, la langue UI est stockée dans `localStorage` (`astronews-locale`) ; les pages sont servies sous `/[locale]/…`. L’URL canonique du site vient de `PUBLIC_SITE_URL`, avec `fallbackSiteUrl` dans `sharedSiteConfig` si la variable d’env est absente. Liens vers la source d’article : `PUBLIC_SHOW_ARTICLE_SOURCE` (remplace `sharedSiteConfig.showArticleSource`). Secrets DB/R2 : `.env.example` et `env.schema` dans `astro.config.ts`. Version Node : `.nvmrc` / `package.json#engines`.

Polices : sous-ensembles `@fontsource` pour cyrillic / cyrillic-ext / latin uniquement. Le fournisseur markdown met en cache les articles selon le mtime des fichiers. Les couvertures passent par `astro:assets` / Vercel Image. Le HTML des articles est assaini à la lecture (tous les fournisseurs) et avant `set:html`. Image OG de secours : `public/og-default.jpg` (1200×630).

### Configuration Supabase

1. Créez un projet sur [Supabase](https://supabase.com).
2. Ouvrez le **SQL Editor**, collez et exécutez le fichier bootstrap unique [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql) (tables, FTS, RPC, RLS, rechargement du schema-cache). Relancez-le sans risque sur les projets plus anciens pour ajouter/remplir `articles.year` pour les archives.
3. **Projets existants (montée en charge pour 100k+ articles) :** exécutez aussi une fois [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql) — ajoute les champs dénormalisés `month` / `ym` / `reading_minutes` / `search_meta`, reconstruit un `search_vector` tronqué (inclut `search_meta`), des index composites feed/archives, et rafraîchit `search_articles` / `get_archive_years`. Comptez plusieurs minutes sur un gros corpus. Relancez ensuite la migration de contenu pour que les upserts gardent ces champs à jour.
4. Env pour l’app (`PUBLIC_DATA_SOURCE=supabase`) :
   - `PRIVATE_SUPABASE_URL` — URL du projet
   - `PRIVATE_SUPABASE_KEY` — clé **anon / publishable** (lecture seule via RLS)
5. Env pour la migration de contenu :
   - définissez `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API → `service_role`) ; contourne RLS pour les upserts
   - ne mettez jamais `service_role` dans le client ni dans git
   - `PRIVATE_SUPABASE_KEY` seul ne suffit pas pour migrate après RLS

Ce fichier est la source de vérité SQL Supabase : `search_vector` tronqué + GIN/`btree_gin`, `search_articles`, `get_authors_paginated`, `get_archive_years`, index trigram et RLS SELECT-only pour `anon` / `authenticated`. Pour Postgres auto-hébergé, utilisez [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql) (même stratégie FTS/index ; le provider cherche via `websearch_to_tsquery`, pas `ILIKE`).

### Configuration Cloudflare D1

Fonctionne depuis le runtime SSR Astro/Vercel actuel via l’**HTTP query API** D1 (même schéma SQLite que Turso).

1. Créez une base D1 dans le [tableau de bord Cloudflare](https://dash.cloudflare.com/) (ou `npx wrangler d1 create masthead-news`).
2. Appliquez le schéma : [`scripts/schema.d1.sql`](scripts/schema.d1.sql) (inclut FTS5 pour la recherche et `articles.year` pour les archives).
   Bases existantes sans FTS : exécutez aussi [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)
   (DDL/triggers uniquement — ensuite `npm run migrate` remplit `articles_fts` par petits lots ;
   un seul `INSERT…SELECT` sur un gros corpus atteint la limite CPU de D1).
   Bases existantes sans `articles.year` : exécutez [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql)
   (DDL/index uniquement — l’archive utilise un fallback `published_at` ; les upserts écrivent `year`.
   Backfill progressif : `npm run backfill:year` — un seul `UPDATE`
   sur un gros corpus atteint les limites CPU / overload de D1).
   Bases existantes nécessitant `month` / `ym` / `reading_minutes` / `search_meta` : exécutez
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql)
   (DDL uniquement — ensuite `npm run migrate` remplit les valeurs à l’upsert ; réappliquez
   [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql) pour que les triggers FTS ajoutent `search_meta`).

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. Env (`PUBLIC_DATA_SOURCE=d1`) :
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID` (ou réutilisez `PRIVATE_R2_ACCOUNT_ID`)
   - `PRIVATE_D1_DATABASE_ID` — UUID de la base
   - `PRIVATE_D1_API_TOKEN` — jeton avec **D1 Read** + **D1 Write**
4. Migrer le contenu : `PUBLIC_DATA_SOURCE=d1 npm run migrate`

Note : l’API REST publique D1 est limitée en débit et destinée à l’app / l’admin. Pour un QPS très élevé, déployez Astro avec l’adaptateur Cloudflare et un binding D1 natif, ou placez un petit proxy Worker devant D1.

### Migration de contenu

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year
npm run backfill:year:env
```

### Téléversement média (Cloudflare R2 ou Supabase Storage S3)

Script unifié : [`scripts/upload-media.ts`](scripts/upload-media.ts) (`--target=r2|supabase`).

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

Les URL médias du site utilisent `PUBLIC_MEDIA_BASE_URL` (CDN R2 ou URL publique du bucket Supabase). Laissez vide pour servir les assets depuis `public/` à la racine du site (`public/_assets/…` → `/_assets/…`).

## Commandes utiles

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | Build de production |
| `npm run preview`       | Aperçu local |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | Tests unitaires (`tests/*.test.ts`) |
| `npm run test:postgres` | Tests du fournisseur Postgres |

CI (branche `vercel`) : lint → format → `astro check` → tests unitaires → deploy. Node depuis `.nvmrc`.

## llms.txt (`/llms.txt`)

Vue d’ensemble du site pour les agents IA selon la proposition [llms.txt](https://llmstxt.org/) v2.1 : H1 + résumé, `Base URL:`, guide **when to use** et listes de liens sélectionnés (pages principales, RSS / Search for Agents / sitemap, articles récents). Les pages HTML annoncent aussi `<link rel="describedby" href="/llms.txt" />`.

Implémentation : [`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts).

## Négociation Markdown (`Accept: text/markdown`)

Les routes document (accueil, articles, about/support, taxonomie, archives, 404) respectent [Accept: text/markdown](https://acceptmarkdown.com/) : la même URL renvoie du Markdown avec `Content-Type: text/markdown; charset=utf-8` et `Vary: Accept`. Les navigateurs reçoivent toujours du HTML. Accept non supporté uniquement → `406`.

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

Implémentation : [`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts).

## Search for Agents (`/.well-known/search`)

Analogue auto-hébergé de [Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/) : les agents IA peuvent découvrir une API de recherche sur le site et récupérer des extraits d’articles pertinents en **Markdown** (pas une réponse générée par IA).

**Découverte** — chaque page HTML inclut :

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

(`PUBLIC_SITE_URL` / `fallbackSiteUrl` est utilisé pour l’URL de l’endpoint.)

**Interroger l’index**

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

**Réponse** — `200` `text/markdown; charset=utf-8` avec `Accept-Query: text/plain, application/json` :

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
| Empty `q` | Markdown d’aide / d’usage |
| No matches | `No results found.` |
| Hits | Jusqu’à **10** extraits, scores ≥ **0.4** |

Implémentation : [`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts). La recherche utilise le fournisseur actif `PUBLIC_DATA_SOURCE` (`searchArticles`) avec classement lexical. Contrairement à AI Search hébergé chez Cloudflare, il n’y a pas de job crawl/index séparé ni de recherche vectorielle hybride.

## Routes

**Une seule locale (preset RU par défaut)** — URLs publiques sans segment de langue :

- `/`, `/page/N` — fil d’accueil
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- Alias préfixés (`/ru/...`) en 301 vers le chemin sans préfixe

**Plusieurs locales (preset bilingue)** — `/{locale}/…` :

- `/` redirige doucement vers `/[locale]` (Accept-Language / préférence stockée)
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- URLs de section sans préfixe redirigent vers la forme préfixée

Aussi : `/sitemap.xml`, `/robots.txt`, `/llms.txt` (aperçu [llms.txt](https://llmstxt.org/) v2.1 pour les agents), `/.well-known/search` (Search for Agents — extraits Markdown pour `?q=`)

## Déploiement

Adaptateur `@astrojs/vercel`, en-têtes de cache dans `vercel.json`.