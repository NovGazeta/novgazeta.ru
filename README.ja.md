# Astro Herald (astro-newspaper)

[English](./README.md) ·
[Deutsch](./README.de.md) ·
[Español](./README.es.md) ·
[Français](./README.fr.md) ·
[**日本語**](./README.ja.md) ·
[한국어](./README.ko.md) ·
[Português](./README.pt.md) ·
[Русский](./README.ru.md) ·
[中文](./README.zh-CN.md)

[Astro](https://astro.build) で構築したオンライン新聞サイトです。記事、ルーブリック、タグ、著者、アーカイブ、検索、RSS、サイトマップを提供します。

## 要件

- Node.js `>= 22.23.4`
- yarn または npm

## クイックスタート

```sh
cp .env.example .env.local
npm install
npm run dev
```

開発サーバー: `http://localhost:4444`

バックグラウンドモード:

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## データソース（`PUBLIC_DATA_SOURCE`）

| Value      | Description |
| ---------- | ----------- |
| `markdown` | ローカルの `.md` ファイル（`PRIVATE_MARKDOWN_ARTICLES_DIR`、未設定時はロケールごとの `markdownArticlesDir` — 例: `src/content/{en,ru}/articles`） |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase（PostgREST） |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1（HTTP クエリ API） |

環境変数の命名: ブラウザに公開してよい値は `PUBLIC_*`、シークレットは `PRIVATE_*`。詳細は [`.env.example`](.env.example) を参照してください。

ブランディングの基本設定は `src/config.ts`（有効なロケールプリセット + `sharedSiteConfig`）にあります。プリセット: `src/config/presets/ru.ts`（デフォルト — 単一 RU ロケール、プレフィックスなし URL 例 `/archive`）と `src/config/presets/bilingual.ts`（EN+RU の例、`/[locale]/…`）。`src/config.ts` の import を変更して切り替えます。ロケールごとのナビ、UI 文字列、markdown ディレクトリ、静的ページ文言（`about` / `support`）は `src/config/locales/{code}.ts` にあります。単一ロケール時は言語切替 UI を非表示にし、公開 URL から言語セグメントを省きます（`/ru/archive` → 301 `/archive`）。複数ロケール時は UI 言語を `localStorage`（`astronews-locale`）に保存し、ページは `/[locale]/…` で配信されます。正規のサイト URL は `PUBLIC_SITE_URL` から取得し、環境変数未設定時は `sharedSiteConfig` の `fallbackSiteUrl` を使用します。記事のソースリンク: `PUBLIC_SHOW_ARTICLE_SOURCE`（`sharedSiteConfig.showArticleSource` を上書き）。DB/R2 のシークレット: `.env.example` と `astro.config.ts` の `env.schema`。Node バージョン: `.nvmrc` / `package.json#engines`。

フォント: `@fontsource` は cyrillic / cyrillic-ext / latin のサブセットのみ。markdown プロバイダはファイルの mtime で記事をキャッシュします。カバー画像は `astro:assets` / Vercel Image を経由。記事 HTML は読み取り時（全プロバイダ）および `set:html` 前にサニタイズされます。フォールバック OG 画像: `public/og-default.jpg`（1200×630）。

### Supabase セットアップ

1. [Supabase](https://supabase.com) でプロジェクトを作成します。
2. **SQL Editor** を開き、ブートストラップ用の単一ファイル [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql) を貼り付けて実行します（テーブル、FTS、RPC、RLS、スキーマキャッシュのリロード）。既存プロジェクトでも安全に再実行でき、アーカイブ用の `articles.year` を追加・バックフィルします。
3. **既存プロジェクト（10 万件超向けスケールアップ）:** あわせて一度 [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql) を実行します — 非正規化の `month` / `ym` / `reading_minutes` / `search_meta` を追加し、切り詰め済み `search_vector`（`search_meta` 含む）を再構築、フィード／アーカイブ用複合インデックスと `search_articles` / `get_archive_years` を更新します。大規模コーパスでは数分かかることがあります。その後コンテンツ migrate を再実行し、upsert で各フィールドを最新に保ってください。
4. アプリ用の環境変数（`PUBLIC_DATA_SOURCE=supabase`）:
   - `PRIVATE_SUPABASE_URL` — プロジェクト URL
   - `PRIVATE_SUPABASE_KEY` — **anon / publishable** キー（RLS 経由の読み取り専用）
5. コンテンツ移行用の環境変数:
   - `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` を設定（Project Settings → API → `service_role`）。upsert 時に RLS をバイパスします
   - `service_role` をクライアントに載せたり git にコミットしたりしないでください
   - RLS 有効後の migrate には `PRIVATE_SUPABASE_KEY` だけでは不十分です

このファイルが Supabase SQL のソースオブトゥルースです: 切り詰め済み `search_vector` + GIN/`btree_gin`、`search_articles`、`get_authors_paginated`、`get_archive_years`、trigram インデックス、`anon` / `authenticated` 向けの SELECT のみ RLS。セルフホスト Postgres では [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql) を使います（同じ FTS／インデックス戦略。プロバイダは `ILIKE` ではなく `websearch_to_tsquery` で検索）。

### Cloudflare D1 セットアップ

D1 **HTTP クエリ API** 経由で、現在の Astro/Vercel SSR ランタイムから動作します（Turso と同じ SQLite スキーマ）。

1. [Cloudflare dashboard](https://dash.cloudflare.com/) で D1 データベースを作成（または `npx wrangler d1 create masthead-news`）。
2. スキーマ適用: [`scripts/schema.d1.sql`](scripts/schema.d1.sql)（検索用 FTS5 とアーカイブ用 `articles.year` を含む）。
   FTS のない既存 DB は [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql) も実行
   （DDL/トリガーのみ — その後 `npm run migrate` が `articles_fts` を小さなバッチで埋めます。
   大きなコーパスへの単一 `INSERT…SELECT` は D1 の CPU 時間制限に当たります）。
   `articles.year` のない既存 DB は [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql) を実行
   （DDL/インデックスのみ — アーカイブは `published_at` フォールバック、upsert が `year` を書き込みます。
   段階バックフィル: `npm run backfill:year` — 大きなコーパスへの単一 `UPDATE`
   は D1 の CPU / overload 制限に当たります）。
   `month` / `ym` / `reading_minutes` / `search_meta` が必要な既存 DB は
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql) を実行
   （DDL のみ — その後 `npm run migrate` が upsert 時に値を埋めます。FTS トリガーが `search_meta` を付与するよう
   [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql) を再適用してください）。

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. 環境変数（`PUBLIC_DATA_SOURCE=d1`）:
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID`（または `PRIVATE_R2_ACCOUNT_ID` を流用）
   - `PRIVATE_D1_DATABASE_ID` — データベース UUID
   - `PRIVATE_D1_API_TOKEN` — **D1 Read** + **D1 Write** 権限のトークン
4. コンテンツ移行: `PUBLIC_DATA_SOURCE=d1 npm run migrate`

注: 公開 D1 REST API はレート制限があり、アプリ／管理用途向けです。非常に高い QPS が必要な場合は、Cloudflare アダプターでネイティブ D1 バインディングを使うか、小さな Worker プロキシで D1 の前段に置いてください。

### コンテンツ移行

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year
npm run backfill:year:env
```

### メディアアップロード（Cloudflare R2 または Supabase Storage S3）

統合スクリプト: [`scripts/upload-media.ts`](scripts/upload-media.ts)（`--target=r2|supabase`）。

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

サイトのメディア URL は `PUBLIC_MEDIA_BASE_URL`（R2 CDN または Supabase の公開バケット URL）を使用します。空のままにすると、サイトルートの `public/` から配信します（`public/_assets/…` → `/_assets/…`）。

## 便利なコマンド

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | 本番ビルド |
| `npm run preview`       | ローカルプレビュー |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | ユニットテスト（`tests/*.test.ts`） |
| `npm run test:postgres` | Postgres プロバイダのテスト |

CI（`vercel` ブランチ）: lint → format → `astro check` → ユニットテスト → deploy。Node は `.nvmrc` から。

## llms.txt (`/llms.txt`)

[llms.txt](https://llmstxt.org/) v2.1 案に沿った、AI エージェント向けサイト概要: H1 + 要約、`Base URL:`、**when to use** のガイダンス、厳選リンク一覧（主要ページ、RSS / Search for Agents / sitemap、直近の記事）。HTML ページでも `<link rel="describedby" href="/llms.txt" />` を出力します。

実装: [`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts)。

## Markdown ネゴシエーション（`Accept: text/markdown`）

ドキュメント系ルート（ホーム、記事、about/support、タクソノミ、アーカイブ、404）は [Accept: text/markdown](https://acceptmarkdown.com/) に対応: 同じ URL で `Content-Type: text/markdown; charset=utf-8` と `Vary: Accept` 付きの Markdown を返します。ブラウザには引き続き HTML。サポート外のみの Accept → `406`。

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

実装: [`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts)。

## Search for Agents (`/.well-known/search`)

[Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/) の自ホスト版: AI エージェントがサイト上の検索 API を発見し、関連記事の抜粋を **Markdown** で取得できます（AI 生成の回答ではありません）。

**Discovery** — すべての HTML ページに含まれます:

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

（エンドポイント URL には `PUBLIC_SITE_URL` / `fallbackSiteUrl` を使用。）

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

**Response** — `200` `text/markdown; charset=utf-8`、`Accept-Query: text/plain, application/json`:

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
| Empty `q` | 使い方 / ヘルプの Markdown |
| No matches | `No results found.` |
| Hits | 最大 **10** 件の抜粋、スコア **0.4** 以上 |

実装: [`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts)。検索は有効な `PUBLIC_DATA_SOURCE` プロバイダの `searchArticles` と字句ランキングを使用。Cloudflare のホスト型 AI Search と違い、別途クロール／インデックスジョブやハイブリッドベクトル検索はありません。

## ルート

**単一ロケール（デフォルト RU プリセット）** — 言語セグメントのない公開 URL:

- `/`, `/page/N` — ホームフィード
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- プレフィックス付きエイリアス（`/ru/...`）は 301 でベアパスへ

**複数ロケール（バイリンガルプリセット）** — `/{locale}/…`:

- `/` は `/[locale]` へソフトリダイレクト（Accept-Language / 保存済み設定）
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- プレフィックスなしのセクション URL はプレフィックス付きへリダイレクト

その他: `/sitemap.xml`, `/robots.txt`, `/llms.txt`（エージェント向け [llms.txt](https://llmstxt.org/) v2.1 概要）、`/.well-known/search`（Search for Agents — `?q=` 向け Markdown 抜粋）

## デプロイ

アダプター `@astrojs/vercel`、キャッシュヘッダーは `vercel.json`。