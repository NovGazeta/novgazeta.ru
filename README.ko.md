# Astro Herald (astro-newspaper)

[English](./README.md) ·
[Deutsch](./README.de.md) ·
[Español](./README.es.md) ·
[Français](./README.fr.md) ·
[日本語](./README.ja.md) ·
[**한국어**](./README.ko.md) ·
[Português](./README.pt.md) ·
[Русский](./README.ru.md) ·
[中文](./README.zh-CN.md)

[Astro](https://astro.build)로 만든 온라인 신문입니다. 기사, 루브릭, 태그, 저자, 아카이브, 검색, RSS, 사이트맵을 제공합니다.

## 요구 사항

- Node.js `>= 22.23.4`
- yarn 또는 npm

## 빠른 시작

```sh
cp .env.example .env.local
npm install
npm run dev
```

개발 서버: `http://localhost:4444`

백그라운드 모드:

```sh
npm run dev:bg
npm run dev:status
npm run dev:logs
npm run dev:stop
```

## 데이터 소스 (`PUBLIC_DATA_SOURCE`)

| Value      | Description |
| ---------- | ----------- |
| `markdown` | 로컬 `.md` 파일(`PRIVATE_MARKDOWN_ARTICLES_DIR`, 미설정 시 로케일별 `markdownArticlesDir` — 예: `src/content/{en,ru}/articles`) |
| `turso`    | LibSQL / Turso |
| `supabase` | Supabase(PostgREST) |
| `postgres` | PostgreSQL |
| `d1`       | Cloudflare D1(HTTP 쿼리 API) |

환경 변수 명명: 브라우저에 안전한 값은 `PUBLIC_*`, 비밀 값은 `PRIVATE_*`. [`.env.example`](.env.example) 참고.

브랜딩 핵심 설정은 `src/config.ts`(활성 로케일 프리셋 + `sharedSiteConfig`)에 있습니다. 프리셋: `src/config/presets/ru.ts`(기본 — 단일 RU 로케일, 접두사 없는 URL 예 `/archive`)과 `src/config/presets/bilingual.ts`(EN+RU 예시, `/[locale]/…`). `src/config.ts`의 import를 바꿔 전환합니다. 로케일별 내비, UI 문자열, markdown 디렉터리, 정적 페이지 문구(`about` / `support`)는 `src/config/locales/{code}.ts`에 있습니다. 단일 로케일이면 언어 전환 UI를 숨기고 공개 URL에서 언어 세그먼트를 생략합니다(`/ru/archive` → 301 `/archive`). 여러 로케일이면 UI 언어를 `localStorage`(`astronews-locale`)에 저장하고 페이지는 `/[locale]/…`로 제공됩니다. 정규 사이트 URL은 `PUBLIC_SITE_URL`에서 가져오며, env가 비어 있으면 `sharedSiteConfig`의 `fallbackSiteUrl`을 씁니다. 기사 소스 링크: `PUBLIC_SHOW_ARTICLE_SOURCE`(`sharedSiteConfig.showArticleSource` 재정의). DB/R2 비밀: `.env.example`과 `astro.config.ts`의 `env.schema`. Node 버전: `.nvmrc` / `package.json#engines`.

글꼴: `@fontsource`는 cyrillic / cyrillic-ext / latin 부분집합만. markdown 프로바이더는 파일 mtime으로 기사를 캐시합니다. 커버는 `astro:assets` / Vercel Image를 거칩니다. 기사 HTML은 읽을 때(모든 프로바이더) 및 `set:html` 전에 살균됩니다. 대체 OG 이미지: `public/og-default.jpg`(1200×630).

### Supabase 설정

1. [Supabase](https://supabase.com)에서 프로젝트를 만듭니다.
2. **SQL Editor**를 열고 부트스트랩 단일 파일 [`scripts/schema.supabase.sql`](scripts/schema.supabase.sql)을 붙여 넣어 실행합니다(테이블, FTS, RPC, RLS, 스키마 캐시 재로드). 기존 프로젝트에서도 안전하게 다시 실행해 아카이브용 `articles.year`를 추가/백필할 수 있습니다.
3. **기존 프로젝트(10만 건 이상 스케일 업):** [`scripts/migrate-pg-scale.sql`](scripts/migrate-pg-scale.sql)도 한 번 실행하세요 — 비정규화 `month` / `ym` / `reading_minutes` / `search_meta`를 추가하고, 잘린 `search_vector`(`search_meta` 포함)를 재구축하며, 피드/아카이브 복합 인덱스와 `search_articles` / `get_archive_years`를 갱신합니다. 큰 코퍼스에서는 수 분이 걸릴 수 있습니다. 이후 콘텐츠 migrate를 다시 실행해 upsert가 필드를 최신으로 유지하게 하세요.
4. 앱용 env(`PUBLIC_DATA_SOURCE=supabase`):
   - `PRIVATE_SUPABASE_URL` — 프로젝트 URL
   - `PRIVATE_SUPABASE_KEY` — **anon / publishable** 키(RLS로 읽기 전용)
5. 콘텐츠 마이그레이션용 env:
   - `PRIVATE_SUPABASE_SERVICE_ROLE_KEY` 설정(Project Settings → API → `service_role`); upsert 시 RLS 우회
   - `service_role`을 클라이언트에 넣거나 git에 커밋하지 마세요
   - RLS 이후 migrate에는 `PRIVATE_SUPABASE_KEY`만으로는 부족합니다

이 파일이 Supabase SQL의 소스 오브 트루스입니다: 잘린 `search_vector` + GIN/`btree_gin`, `search_articles`, `get_authors_paginated`, `get_archive_years`, trigram 인덱스, `anon` / `authenticated`용 SELECT 전용 RLS. 자체 호스팅 Postgres는 [`scripts/schema.postgres.sql`](scripts/schema.postgres.sql)을 사용하세요(동일한 FTS/인덱스 전략; 프로바이더는 `ILIKE`가 아니라 `websearch_to_tsquery`로 검색).

### Cloudflare D1 설정

D1 **HTTP 쿼리 API**를 통해 현재 Astro/Vercel SSR 런타임에서 동작합니다(Turso와 동일한 SQLite 스키마).

1. [Cloudflare dashboard](https://dash.cloudflare.com/)에서 D1 데이터베이스 생성(또는 `npx wrangler d1 create masthead-news`).
2. 스키마 적용: [`scripts/schema.d1.sql`](scripts/schema.d1.sql)(검색용 FTS5와 아카이브용 `articles.year` 포함).
   FTS가 없는 기존 DB는 [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)도 실행
   (DDL/트리거만 — 이후 `npm run migrate`가 `articles_fts`를 작은 배치로 채웁니다.
   큰 코퍼스에 대한 단일 `INSERT…SELECT`는 D1 CPU 시간 제한에 걸립니다).
   `articles.year`가 없는 기존 DB는 [`scripts/migrate-articles-year.sql`](scripts/migrate-articles-year.sql) 실행
   (DDL/인덱스만 — 아카이브는 `published_at` 폴백, upsert가 `year`를 기록합니다.
   단계적 백필: `npm run backfill:year` — 큰 코퍼스에 대한 단일 `UPDATE`는
   D1 CPU / overload 제한에 걸립니다).
   `month` / `ym` / `reading_minutes` / `search_meta`가 필요한 기존 DB는
   [`scripts/migrate-articles-service-fields.sql`](scripts/migrate-articles-service-fields.sql) 실행
   (DDL만 — 이후 `npm run migrate`가 upsert 시 값을 채웁니다. FTS 트리거가 `search_meta`를 붙이도록
   [`scripts/migrate-d1-fts.sql`](scripts/migrate-d1-fts.sql)을 다시 적용하세요).

```sh
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
# existing DB upgrade:
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
```

3. Env(`PUBLIC_DATA_SOURCE=d1`):
   - `PRIVATE_CLOUDFLARE_ACCOUNT_ID`(또는 `PRIVATE_R2_ACCOUNT_ID` 재사용)
   - `PRIVATE_D1_DATABASE_ID` — 데이터베이스 UUID
   - `PRIVATE_D1_API_TOKEN` — **D1 Read** + **D1 Write** 권한 토큰
4. 콘텐츠 마이그레이션: `PUBLIC_DATA_SOURCE=d1 npm run migrate`

참고: 공개 D1 REST API는 rate limit이 있으며 앱/관리 용도입니다. 매우 높은 QPS가 필요하면 Cloudflare 어댑터로 네이티브 D1 바인딩을 쓰거나 작은 Worker 프록시로 D1 앞단을 두세요.

### 콘텐츠 마이그레이션

```sh
npm run migrate
npm run migrate:skip
npm run migrate:env
npm run backfill:year
npm run backfill:year:env
```

### 미디어 업로드 (Cloudflare R2 또는 Supabase Storage S3)

통합 스크립트: [`scripts/upload-media.ts`](scripts/upload-media.ts)(`--target=r2|supabase`).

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

사이트 미디어 URL은 `PUBLIC_MEDIA_BASE_URL`(R2 CDN 또는 Supabase 공개 버킷 URL)을 사용합니다. 비워 두면 사이트 루트의 `public/`에서 제공합니다(`public/_assets/…` → `/_assets/…`).

## 유용한 명령

| Command                 | Action |
| ----------------------- | ------ |
| `npm run build`         | 프로덕션 빌드 |
| `npm run preview`       | 로컬 미리보기 |
| `npm run astro:check`   | `astro check` |
| `npm run lint`          | ESLint |
| `npm run verify`        | astro:check + lint + format:check |
| `npm test`              | 단위 테스트(`tests/*.test.ts`) |
| `npm run test:postgres` | Postgres 프로바이더 테스트 |

CI(`vercel` 브랜치): lint → format → `astro check` → 단위 테스트 → deploy. Node는 `.nvmrc`에서.

## llms.txt (`/llms.txt`)

[llms.txt](https://llmstxt.org/) v2.1 제안에 따른 AI 에이전트용 사이트 개요: H1 + 요약, `Base URL:`, **when to use** 안내, 선별 링크 목록(주요 페이지, RSS / Search for Agents / sitemap, 최근 기사). HTML 페이지에도 `<link rel="describedby" href="/llms.txt" />`를 표시합니다.

구현: [`src/pages/llms.txt.ts`](src/pages/llms.txt.ts) + [`src/lib/llmsTxt.ts`](src/lib/llmsTxt.ts).

## Markdown 협상 (`Accept: text/markdown`)

문서 경로(홈, 기사, about/support, 분류, 아카이브, 404)는 [Accept: text/markdown](https://acceptmarkdown.com/)을 따릅니다: 동일 URL에서 `Content-Type: text/markdown; charset=utf-8`과 `Vary: Accept`로 Markdown을 반환합니다. 브라우저는 여전히 HTML. 지원되지 않는 Accept만 → `406`.

```bash
curl -sI -H "Accept: text/markdown" https://example.com/
curl -s  -H "Accept: text/markdown" https://example.com/articles/2026/03/slug
```

구현: [`src/middleware.ts`](src/middleware.ts) + [`src/lib/acceptNegotiation.ts`](src/lib/acceptNegotiation.ts) + [`src/lib/markdownViews.ts`](src/lib/markdownViews.ts).

## Search for Agents (`/.well-known/search`)

[Cloudflare Search for Agents](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/)의 자체 호스팅 유사 구현: AI 에이전트가 사이트 검색 API를 발견하고 관련 기사 구절을 **Markdown**으로 가져옵니다(AI 생성 답변이 아님).

**Discovery** — 모든 HTML 페이지에 포함:

```html
<meta name="agent:instructions" content="Use this search API…" />
<meta name="agent:endpoint" content="https://example.com/.well-known/search?q={query}" />
<meta name="agent:method" content="GET" />
<meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/" />
```

(엔드포인트 URL에는 `PUBLIC_SITE_URL` / `fallbackSiteUrl` 사용.)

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

**Response** — `200` `text/markdown; charset=utf-8`, `Accept-Query: text/plain, application/json`:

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
| Empty `q` | 사용법 / 도움말 Markdown |
| No matches | `No results found.` |
| Hits | 최대 **10**개 구절, 점수 **0.4** 이상 |

구현: [`src/pages/.well-known/search.ts`](src/pages/.well-known/search.ts) + [`src/lib/agentSearch.ts`](src/lib/agentSearch.ts). 검색은 활성 `PUBLIC_DATA_SOURCE` 프로바이더의 `searchArticles`와 어휘 순위를 사용합니다. Cloudflare 호스팅 AI Search와 달리 별도 크롤/인덱스 작업이나 하이브리드 벡터 검색은 없습니다.

## 라우트

**단일 로케일(기본 RU 프리셋)** — 언어 세그먼트 없는 공개 URL:

- `/`, `/page/N` — 홈 피드
- `/articles/...`, `/authors`, `/author/[slug]`, `/rubrics`, `/rubric/[slug]`, `/tags`, `/tag/...`
- `/archive`, `/search`, `/saved`, `/about`, `/support`, `/rss.xml`
- 접두사 별칭(`/ru/...`)은 301로 베어 경로로

**여러 로케일(이중 언어 프리셋)** — `/{locale}/…`:

- `/`는 `/[locale]`로 소프트 리다이렉트(Accept-Language / 저장된 설정)
- `/[locale]/articles/...`, `/[locale]/authors`, `/[locale]/archive`, …
- 접두사 없는 섹션 URL은 접두사 형태로 리다이렉트

또한: `/sitemap.xml`, `/robots.txt`, `/llms.txt`([llms.txt](https://llmstxt.org/) v2.1 에이전트 개요), `/.well-known/search`(Search for Agents — `?q=`용 Markdown 구절)

## 배포

어댑터 `@astrojs/vercel`, 캐시 헤더는 `vercel.json`.