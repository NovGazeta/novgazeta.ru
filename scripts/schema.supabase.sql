-- =============================================================================
-- Astro Herald — Supabase schema (single bootstrap file)
-- =============================================================================
-- Apply once on a new project (or re-run safely on an existing one):
--   Supabase Dashboard → SQL Editor → New query → paste this file → Run.
--
-- Includes: tables, indexes, pg_trgm, FTS (search_vector), RPCs, RLS/GRANTs.
-- Idempotent: IF NOT EXISTS / OR REPLACE / DROP POLICY IF EXISTS.
-- Ends with NOTIFY so PostgREST reloads the schema cache.
--
-- Keys
-- ----
-- Runtime (Astro SSR, PUBLIC_DATA_SOURCE=supabase):
--   SUPABASE_URL  +  SUPABASE_KEY (anon / publishable) → SELECT via RLS
--
-- Content migrate (scripts/migrate.ts):
--   SUPABASE_SERVICE_ROLE_KEY (Dashboard → Project Settings → API → service_role)
--   Never expose service_role in the browser or commit it to git.
--
-- RPCs (granted to anon / authenticated)
-- --------------------------------------
--   get_authors_paginated(limit, offset)
--   search_articles(query, language, limit, offset)
--   get_archive_years(language)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.rubrics (
  id text primary key,
  language text not null default 'en',
  slug text not null,
  name text not null,
  unique (language, slug)
);

create table if not exists public.authors (
  id text primary key,
  language text not null default 'en',
  slug text not null,
  name text not null,
  role text not null default '',
  bio text not null default '',
  avatar text,
  unique (language, slug)
);

create table if not exists public.tags (
  id text primary key,
  language text not null default 'en',
  slug text not null,
  name text not null,
  unique (language, slug)
);

create table if not exists public.articles (
  id text primary key,
  language text not null default 'en',
  slug text not null,
  source text not null default '',
  title text not null,
  subtitle text not null default '',
  content_html text not null default '',
  plain_text text not null default '',
  published_at timestamptz not null,
  updated_at timestamptz,
  -- UTC calendar year of published_at — denormalized for archive listings.
  year integer not null default 0,
  rubric_id text not null references public.rubrics(id) on delete restrict,
  genre text not null default '',
  cover_image text,
  cover_caption text,
  featured boolean not null default false,
  unique (language, slug)
);

create table if not exists public.article_authors (
  article_id text not null references public.articles(id) on delete cascade,
  author_id text not null references public.authors(id) on delete cascade,
  position integer not null default 0,
  primary key (article_id, author_id)
);

create table if not exists public.article_tags (
  article_id text not null references public.articles(id) on delete cascade,
  tag_id text not null references public.tags(id) on delete cascade,
  primary key (article_id, tag_id)
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index if not exists idx_articles_published_at
  on public.articles (published_at desc);

-- Upgrade older installs that predate articles.year (CREATE TABLE IF NOT EXISTS
-- does not add columns to existing tables).
alter table public.articles
  add column if not exists year integer not null default 0;

update public.articles
set year = coalesce(extract(year from published_at at time zone 'UTC')::int, 0)
where year = 0;

create index if not exists idx_articles_year
  on public.articles (year desc);

create index if not exists idx_articles_language_year
  on public.articles (language, year desc);

create index if not exists idx_articles_language_published
  on public.articles (language, published_at desc);

create index if not exists idx_articles_rubric_published
  on public.articles (rubric_id, published_at desc);

create index if not exists idx_articles_rubric_id
  on public.articles (rubric_id);

create index if not exists idx_article_authors_author_id
  on public.article_authors (author_id);

create index if not exists idx_article_authors_article_pos
  on public.article_authors (article_id, position asc);

create index if not exists idx_article_tags_tag_id
  on public.article_tags (tag_id);

create index if not exists idx_rubrics_language
  on public.rubrics (language);

create index if not exists idx_authors_language
  on public.authors (language);

create index if not exists idx_tags_language
  on public.tags (language);

-- Trigram indexes (partial name / title matches; complements FTS)
create extension if not exists pg_trgm;

create index if not exists idx_articles_title_trgm
  on public.articles using gin (title gin_trgm_ops);

create index if not exists idx_articles_subtitle_trgm
  on public.articles using gin (subtitle gin_trgm_ops);

create index if not exists idx_articles_genre_trgm
  on public.articles using gin (genre gin_trgm_ops);

create index if not exists idx_rubrics_name_trgm
  on public.rubrics using gin (name gin_trgm_ops);

create index if not exists idx_authors_name_trgm
  on public.authors using gin (name gin_trgm_ops);

create index if not exists idx_tags_name_trgm
  on public.tags using gin (name gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- Full-text search (tsvector + GIN)
-- ---------------------------------------------------------------------------
-- Config `simple`: works for mixed ru/en without stemming mismatch.
-- Weights: A title, B subtitle, C genre, D body (plain_text).
-- Generated STORED column backfills existing rows automatically.

do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'articles'
      and column_name = 'search_vector'
  ) then
    alter table public.articles
      add column search_vector tsvector
      generated always as (
        setweight(to_tsvector('simple', coalesce(title, '')), 'A')
        || setweight(to_tsvector('simple', coalesce(subtitle, '')), 'B')
        || setweight(to_tsvector('simple', coalesce(genre, '')), 'C')
        || setweight(to_tsvector('simple', coalesce(plain_text, '')), 'D')
      ) stored;
  end if;
end $$;

create index if not exists idx_articles_search_vector
  on public.articles using gin (search_vector);

-- ---------------------------------------------------------------------------
-- RPC: authors list with article counts (used by SupabaseProvider)
-- ---------------------------------------------------------------------------

create or replace function public.get_authors_paginated(
  p_limit integer,
  p_offset integer
)
returns table (
  id text,
  language text,
  slug text,
  name text,
  role text,
  bio text,
  avatar text,
  article_count bigint,
  total_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with counted as (
    select
      a.id,
      a.language,
      a.slug,
      a.name,
      a.role,
      a.bio,
      a.avatar,
      count(aa.article_id)::bigint as article_count
    from public.authors a
    inner join public.article_authors aa on aa.author_id = a.id
    group by a.id, a.language, a.slug, a.name, a.role, a.bio, a.avatar
  ),
  ranked as (
    select
      c.*,
      count(*) over ()::bigint as total_count
    from counted c
    order by c.article_count desc, c.name asc
  )
  select
    r.id,
    r.language,
    r.slug,
    r.name,
    r.role,
    r.bio,
    r.avatar,
    r.article_count,
    r.total_count
  from ranked r
  limit greatest(p_limit, 0)
  offset greatest(p_offset, 0);
$$;

grant execute on function public.get_authors_paginated(integer, integer)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC: full-text article search (used by SupabaseProvider)
-- ---------------------------------------------------------------------------
-- Matches article search_vector (ranked) plus author / rubric / tag names.
-- websearch_to_tsquery supports quotes, or, -negation (Postgres websearch syntax).
-- p_language null = all locales; p_limit null = no LIMIT (caller paginates in app).

create or replace function public.search_articles(
  p_query text,
  p_language text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id text,
  rank real,
  published_at timestamptz,
  total_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with q as (
    select websearch_to_tsquery('simple', btrim(coalesce(p_query, ''))) as tsq
  ),
  matched as (
    select
      a.id,
      ts_rank_cd(a.search_vector, q.tsq)::real as rank,
      a.published_at
    from public.articles a
    cross join q
    where q.tsq::text <> ''
      and a.search_vector @@ q.tsq
      and (p_language is null or a.language = p_language)

    union all

    select
      a.id,
      0.28::real as rank,
      a.published_at
    from public.articles a
    inner join public.rubrics r on r.id = a.rubric_id
    cross join q
    where q.tsq::text <> ''
      and to_tsvector('simple', coalesce(r.name, '')) @@ q.tsq
      and (p_language is null or a.language = p_language)

    union all

    select
      a.id,
      0.36::real as rank,
      a.published_at
    from public.articles a
    inner join public.article_authors aa on aa.article_id = a.id
    inner join public.authors au on au.id = aa.author_id
    cross join q
    where q.tsq::text <> ''
      and to_tsvector('simple', coalesce(au.name, '')) @@ q.tsq
      and (p_language is null or a.language = p_language)

    union all

    select
      a.id,
      0.32::real as rank,
      a.published_at
    from public.articles a
    inner join public.article_tags atg on atg.article_id = a.id
    inner join public.tags t on t.id = atg.tag_id
    cross join q
    where q.tsq::text <> ''
      and to_tsvector('simple', coalesce(t.name, '')) @@ q.tsq
      and (p_language is null or a.language = p_language)
  ),
  best as (
    select
      m.id,
      max(m.rank) as rank,
      max(m.published_at) as published_at
    from matched m
    group by m.id
  ),
  ranked as (
    select
      b.id,
      b.rank,
      b.published_at,
      count(*) over ()::bigint as total_count
    from best b
    -- Site search + Search for Agents: newest articles first (rank is secondary).
    order by b.published_at desc, b.rank desc, b.id
  )
  select
    r.id,
    r.rank,
    r.published_at,
    r.total_count
  from ranked r
  limit case when p_limit is null then null else greatest(p_limit, 0) end
  offset greatest(coalesce(p_offset, 0), 0);
$$;

grant execute on function public.search_articles(text, text, integer, integer)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC: archive year counts (avoids PostgREST 1000-row select cap)
-- ---------------------------------------------------------------------------

create or replace function public.get_archive_years(
  p_language text default null
)
returns table (
  year integer,
  article_count bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    pub_year as year,
    count(*)::bigint as article_count
  from (
    select
      coalesce(
        nullif(a.year, 0),
        extract(year from a.published_at at time zone 'UTC')::int
      ) as pub_year
    from public.articles a
    where p_language is null or a.language = p_language
  ) as t
  where pub_year > 0
  group by pub_year
  order by pub_year desc;
$$;

grant execute on function public.get_archive_years(text)
  to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security + table GRANTs
-- ---------------------------------------------------------------------------
-- RLS policies alone are not enough: roles also need GRANT SELECT on tables.
-- Public read for PostgREST (anon / authenticated).
-- No write policies / GRANTs: INSERT/UPDATE/DELETE require service_role (bypasses RLS).
-- Do not grant write access to the anon key for local debugging.

grant usage on schema public to anon, authenticated;

grant select on table
  public.rubrics,
  public.authors,
  public.tags,
  public.articles,
  public.article_authors,
  public.article_tags
  to anon, authenticated;

alter table public.rubrics enable row level security;
alter table public.authors enable row level security;
alter table public.tags enable row level security;
alter table public.articles enable row level security;
alter table public.article_authors enable row level security;
alter table public.article_tags enable row level security;

drop policy if exists rubrics_select_public on public.rubrics;
create policy rubrics_select_public
  on public.rubrics
  for select
  to anon, authenticated
  using (true);

drop policy if exists authors_select_public on public.authors;
create policy authors_select_public
  on public.authors
  for select
  to anon, authenticated
  using (true);

drop policy if exists tags_select_public on public.tags;
create policy tags_select_public
  on public.tags
  for select
  to anon, authenticated
  using (true);

drop policy if exists articles_select_public on public.articles;
create policy articles_select_public
  on public.articles
  for select
  to anon, authenticated
  using (true);

drop policy if exists article_authors_select_public on public.article_authors;
create policy article_authors_select_public
  on public.article_authors
  for select
  to anon, authenticated
  using (true);

drop policy if exists article_tags_select_public on public.article_tags;
create policy article_tags_select_public
  on public.article_tags
  for select
  to anon, authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- Reload PostgREST schema cache (RPCs / columns visible immediately)
-- ---------------------------------------------------------------------------

notify pgrst, 'reload schema';
