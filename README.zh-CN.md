# Astro Herald (astro-newspaper)

[English](./README.md) ·
[Deutsch](./README.de.md) ·
[Español](./README.es.md) ·
[Français](./README.fr.md) ·
[日本語](./README.ja.md) ·
[한국어](./README.ko.md) ·
[Português](./README.pt.md) ·
[Русский](./README.ru.md) ·
[**中文**](./README.zh-CN.md)

基于 [Astro](https://astro.build) 的在线报纸：文章、栏目、标签、作者、归档、搜索、RSS 与站点地图。

## 要求

- Node.js `>= 22.23.4`
- yarn 或 npm

## 快速开始

```sh
cp .env.example .env.local
npm install
npm run dev
```

开发服务器：`http://localhost:4444`

后台模式：

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## 数据源（`PUBLIC_DATA_SOURCE`）

| Value      | Description |
| ---------- | ----------- |
| `markdown` | 本地 `.md` 文件（`PRIVATE_MARKDOWN_ARTICLES_DIR`，否则按语言的 `markdownArticlesDir` — 例如 `src/content/{en,ru}/articles`） |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase（PostgREST） |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1（HTTP 查询 API） |

环境变量命名：浏览器可暴露的值用 `PUBLIC_*`，密钥用 `PRIVATE_*`。参见 [`.env.example`](.env.example)。

品牌相关核心配置在 `src/config.ts`（当前语言预设 + `sharedSiteConfig`）。预设：`src/config/presets/ru.ts`（默认 — 单一 RU 语言、无前缀 URL 如 `/archive`）与 `src/config/presets/bilingual.ts`（EN+RU 示例，`/[locale]/…`）。在 `src/config.ts` 中修改 import 即可切换。各语言的导航、UI 文案、markdown 目录与静态页文案（`about` / `support`）在 `src/config/locales/{code}.ts`。单一语言时隐藏语言切换器，公开 URL 省略语言段（`/ru/archive` → 301 `/archive`）。多语言时 UI 语言保存在 `localStorage`（`astronews-locale`）；页面以 `/[locale]/…` 提供。规范站点 URL 来自 `PUBLIC_SITE_URL`，未设置 env 时使用 `sharedSiteConfig` 的 `fallbackSiteUrl`。文章来源链接：`PUBLIC_SHOW_ARTICLE_SOURCE`（覆盖 `sharedSiteConfig.showArticleSource`）。DB/R2 密钥：`.env.example` 与 `astro.config.ts` 中的 `env.schema`。Node 版本：`.nvmrc` / `package.json#engines`。

字体：`@fontsource` 仅包含 cyrillic / cyrillic-ext / latin 子集。markdown 提供方按文件 mtime 缓存文章。封面经 `astro:assets` / Vercel Image。文章 HTML 在读取时（所有提供方）及 `set:html` 前进行净化。备用 OG 图：`public/og-default.jpg`（1200×630）。

### Supabase 配置

1. 在 [Supabase](https://supabase.com) 创建项目。
2. 打开 **SQL Editor**，粘贴并运行唯一引导文件 [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql)（表、FTS、RPC、RLS、模式缓存重载）。可在旧项目上安全重跑，以添加/回填归档用的 `articles.year`。
3. **已有项目（面向 10 万+ 篇文章的扩容）：** 再运行一次 [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql) — 添加反规范化字段 `month` / `ym` / `reading_minutes` / `search_meta`，重建截断后的 `search_vector`（含 `search_meta`）、信息流/归档复合索引，并刷新 `search_articles` / `get_archive_years`。大型语料可能需要数分钟。之后重新跑内容迁移，以便 upsert 保持这些字段最新。
4. 应用环境变量（`PUBLIC_DATA_SOURCE=supabase`）：
   - `PRIVATE_SUPABASE_URL` — 项目 URL
   - `PRIVATE_SUPABASE_KEY` — **anon / publishable** 密钥（经 RLS 只读）
5. 内容迁移环境变量：
   - 设置 `PRIVATE_SUPABASE_SERVICE_ROLE_KEY`（Project Settings → API → `service_role`）；upsert 时绕过 RLS
   - 切勿将 `service_role` 放入客户端或提交到 git
   - 启用 RLS 后仅靠 `PRIVATE_SUPABASE_KEY` 不足以执行 migrate

该文件是 Supabase SQL 的真相源：截断后的 `search_vector` + GIN/`btree_gin`、`search_articles`、`get_authors_paginated`、`get_archive_years`、trigram 索引，以及面向 `anon` / `authenticated` 的仅 SELECT RLS。自托管 Postgres 请使用 [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql)（相同的 FTS/索引策略；提供方通过 `websearch_to_tsquery` 搜索，而非 `ILIKE`）。

### Cloudflare D1 配置

通过 D1 **HTTP 查询 API** 在当前 Astro/Vercel SSR 运行时中工作（与 Turso 相同的 SQLite 模式）。

1. 在 [Cloudflare dashboard](https://dash.cloudflare.com/) 创建 D1 数据库（或 `npx wrangler d1 create masthead-news`）。
2. 应用模式：[`scripts/schema.d1.sql`](scripts/schema.d1.sql)（含用于搜索的 FTS5 与归档用的 `articles.year`）。
   尚无 FTS 的已有库：另运行 [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)
   （仅 DDL/触发器 — 随后 `npm run migrate` 以小批次回填 `articles_fts`；
   对大型语料的一次 `INSERT…SELECT` 会触达 D1 CPU 时间限制）。
   尚无 `articles.year` 的已有库：运行 [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql)
   （仅 DDL/索引 — 归档可用 `published_at` 回退；upsert 会写入 `year`。
   分批回填：`npm run backfill:year` — 对大型语料的一次 `UPDATE`
   会触达 D1 CPU / overload 限制）。
   需要 `month` / `ym` / `reading_minutes` / `search_meta` 的已有库：运行
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql)
   （仅 DDL — 随后 `npm run migrate` 在 upsert 时写入值；请重新应用
   [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)，使 FTS 触发器附加 `search_meta`）。

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. 环境变量（`PUBLIC_DATA_SOURCE=d1`）：
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID`（或复用 `PRIVATE_R2_ACCOUNT_ID`）
   - `PRIVATE_D1_DATABASE_ID` — 数据库 UUID
   - `PRIVATE_D1_API_TOKEN` — 具备 **D1 Read** + **D1 Write** 的令牌
4. 迁移内容：`PUBLIC_DATA_SOURCE=d1 npm run migrate`

说明：公开 D1 REST API 有速率限制，面向应用/管理用途。若 QPS 极高，可将 Astro 部署在 Cloudflare 适配器上使用原生 D1 绑定，或在 D1 前加小型 Worker 代理。

### 内容迁移

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year
npm run backfill:year:env
```

### 媒体上传（Cloudflare R2 或 Supabase Storage S3）

统一脚本：[`scripts/upload-media.ts`](scripts/upload-media.ts)（`--target=r2|supabase`）。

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

站点媒体 URL 使用 `PUBLIC_MEDIA_BASE_URL`（R2 CDN 或 Supabase 公开桶 URL）。留空则从站点根目录的 `public/` 提供（`public/_assets/…` → `/_assets/…`）。

## 常用命令

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | 生产构建 |
| `npm run preview`       | 本地预览 |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | 单元测试（`tests/*.test.ts`） |
| `npm run test:postgres` | Postgres 提供方测试 |

CI（`vercel` 分支）：lint → format → `astro check` → 单元测试 → deploy。Node 来自 `.nvmrc`。

## llms.txt (`/llms.txt`)

按 [llms.txt](https://llmstxt.org/) v2.1 提案为 AI 智能体提供的站点概览：H1 + 摘要、`Base URL:`、**when to use** 指引，以及精选链接（主要页面、RSS / Search for Agents / sitemap、近期文章）。HTML 页面也会声明 `<link rel="describedby" href="/llms.txt" />`。

实现：[`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts)。

## Markdown 协商（`Accept: text/markdown`）

文档路由（首页、文章、about/support、分类、归档、404）遵循 [Accept: text/markdown](https://acceptmarkdown.com/)：同一 URL 在协商时返回 Markdown，并带 `Content-Type: text/markdown; charset=utf-8` 与 `Vary: Accept`。浏览器仍获得 HTML。仅含不支持的 Accept → `406`。

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

实现：[`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts)。

## Search for Agents (`/.well-known/search`)

[Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/) 的自托管类似实现：AI 智能体可发现站点上的搜索 API，并以 **Markdown** 获取相关文章片段（非 AI 生成的答案）。

**Discovery** — 每个 HTML 页面包含：

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

（端点 URL 使用 `PUBLIC_SITE_URL` / `fallbackSiteUrl`。）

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

**Response** — `200` `text/markdown; charset=utf-8`，带 `Accept-Query: text/plain, application/json`：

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
| Empty `q` | 用法 / 帮助 Markdown |
| No matches | `No results found.` |
| Hits | 最多 **10** 条片段，分数 ≥ **0.4** |

实现：[`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts)。搜索使用当前 `PUBLIC_DATA_SOURCE` 提供方的 `searchArticles` 与词法排序。与 Cloudflare 托管 AI Search 不同，没有单独的爬取/索引任务或混合向量搜索。

## 路由

**单一语言（默认 RU 预设）** — 公开 URL 无语言段：

- `/`, `/page/N` — 首页 feed
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- 带前缀别名（`/ru/...`）301 到无前缀路径

**多语言（双语预设）** — `/{locale}/…`：

- `/` 软重定向到 `/[locale]`（Accept-Language / 已存偏好）
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- 无前缀栏目 URL 重定向到带前缀形式

另有：`/sitemap.xml`、`/robots.txt`、`/llms.txt`（面向智能体的 [llms.txt](https://llmstxt.org/) v2.1 概览）、`/.well-known/search`（Search for Agents — `?q=` 的 Markdown 片段）

## 部署

适配器 `@astrojs/vercel`，缓存头在 `vercel.json`。