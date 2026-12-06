-- =============================================================================
-- Scale upgrade for Postgres / Supabase (existing projects)
-- =============================================================================
-- Apply once after pulling schema changes (SQL Editor or psql):
--   - Truncated search_vector (20k body) + GIN / btree_gin(language, search_vector)
--   - Composite feed/archive/join indexes
--   - FTS indexes on author/tag/rubric names
--   - Replaces search_articles / get_archive_years (Supabase)
--
-- Safe to re-run. DROP of search_vector rebuilds FTS for all rows — expect
-- several minutes on 100k+ articles; prefer a maintenance window.
-- =============================================================================

create extension if not exists pg_trgm;
create extension if not exists btree_gin;

-- Service / calendar columns (no-op when already filled)
alter table public.articles add column if not exists year integer not null default 0;
alter table public.articles add column if not exists month integer not null default 0;
alter table public.articles add column if not exists ym integer not null default 0;
alter table public.articles add column if not exists reading_minutes integer not null default 0;
alter table public.articles add column if not exists search_meta text not null default '';
alter table public.articles add column if not exists draft boolean not null default false;

update public.articles
set
  year = coalesce(extract(year from published_at at time zone 'UTC')::int, 0),
  month = coalesce(extract(month from published_at at time zone 'UTC')::int, 0),
  ym = (
    coalesce(extract(year from published_at at time zone 'UTC')::int, 0) * 100
    + coalesce(extract(month from published_at at time zone 'UTC')::int, 0)
  )
where year = 0 or month = 0 or ym = 0;

-- reading_minutes from plain_text word count (~200 wpm); skip rows already set
update public.articles
set reading_minutes = greatest(
  1,
  round(
    greatest(
      1,
      cardinality(regexp_split_to_array(btrim(coalesce(plain_text, '')), '\s+'))
    )::numeric / 200
  )::int
)
where reading_minutes = 0
  and length(btrim(coalesce(plain_text, ''))) > 0;

-- Bake rubric / authors / tags into search_meta for JOIN-free FTS
update public.articles a
set search_meta = btrim(both ' ' from concat_ws(
  ' ',
  nullif(btrim(coalesce(r.name, '')), ''),
  nullif(btrim(coalesce(a.genre, '')), ''),
  (
    select string_agg(x.name, ' ' order by x.name)
    from (
      select distinct au.name
      from public.article_authors aa
      join public.authors au on au.id = aa.author_id
      where aa.article_id = a.id
        and btrim(coalesce(au.name, '')) <> ''
    ) as x
  ),
  (
    select string_agg(x.name, ' ' order by x.name)
    from (
      select distinct t.name
      from public.article_tags atg
      join public.tags t on t.id = atg.tag_id
      where atg.article_id = a.id
        and btrim(coalesce(t.name, '')) <> ''
    ) as x
  )
))
from public.rubrics r
where r.id = a.rubric_id
  and (a.search_meta is null or a.search_meta = '');

-- ---------------------------------------------------------------------------
-- Feed / archive / join indexes
-- ---------------------------------------------------------------------------

create index if not exists idx_articles_published_at
  on public.articles (published_at desc);

create index if not exists idx_articles_published_at_desc
  on public.articles (published_at desc);

create index if not exists idx_articles_language_published
  on public.articles (language, published_at desc);

create index if not exists idx_articles_language_published_desc
  on public.articles (language, published_at desc);

create index if not exists idx_articles_year
  on public.articles (year desc)
  where year > 0;

create index if not exists idx_articles_year_desc
  on public.articles (year desc)
  where year > 0;

create index if not exists idx_articles_language_year
  on public.articles (language, year desc)
  where year > 0;

create index if not exists idx_articles_language_year_published
  on public.articles (language, year desc, published_at desc)
  where year > 0;

create index if not exists idx_articles_language_year_published_desc
  on public.articles (language, year desc, published_at desc)
  where year > 0;

create index if not exists idx_articles_language_ym
  on public.articles (language, ym desc)
  where ym > 0;

create index if not exists idx_articles_language_ym_desc
  on public.articles (language, ym desc)
  where ym > 0;

create index if not exists idx_articles_language_year_month_published
  on public.articles (language, year desc, month desc, published_at desc)
  where year > 0;

create index if not exists idx_articles_language_year_month_published_desc
  on public.articles (language, year desc, month desc, published_at desc)
  where year > 0;

create index if not exists idx_articles_rubric_published
  on public.articles (rubric_id, published_at desc);

create index if not exists idx_articles_rubric_published_desc
  on public.articles (rubric_id, published_at desc);

create index if not exists idx_articles_rubric_language_published
  on public.articles (rubric_id, language, published_at desc);

create index if not exists idx_articles_rubric_language_published_desc
  on public.articles (rubric_id, language, published_at desc);

create index if not exists idx_article_authors_author_article
  on public.article_authors (author_id, article_id);

create index if not exists idx_article_tags_tag_article
  on public.article_tags (tag_id, article_id);

create index if not exists idx_rubrics_language_slug
  on public.rubrics (language, slug);

create index if not exists idx_authors_language_slug
  on public.authors (language, slug);

create index if not exists idx_tags_language_slug
  on public.tags (language, slug);

-- ---------------------------------------------------------------------------
-- Rebuild search_vector with truncated body (drops old unbounded generated col)
-- ---------------------------------------------------------------------------

drop index if exists public.idx_articles_search_vector;
drop index if exists public.idx_articles_language_search_vector;

alter table public.articles drop column if exists search_vector;

alter table public.articles
  add column search_vector tsvector
  generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A')
    || setweight(to_tsvector('simple', coalesce(subtitle, '')), 'B')
    || setweight(to_tsvector('simple', coalesce(genre, '')), 'C')
    || setweight(to_tsvector('simple', coalesce(search_meta, '')), 'B')
    || setweight(to_tsvector('simple', left(coalesce(plain_text, ''), 20000)), 'D')
  ) stored;

create index if not exists idx_articles_search_vector
  on public.articles using gin (search_vector);

create index if not exists idx_articles_language_search_vector
  on public.articles using gin (language, search_vector);

create index if not exists idx_authors_name_fts
  on public.authors using gin (to_tsvector('simple', coalesce(name, '')));

create index if not exists idx_tags_name_fts
  on public.tags using gin (to_tsvector('simple', coalesce(name, '')));

create index if not exists idx_rubrics_name_fts
  on public.rubrics using gin (to_tsvector('simple', coalesce(name, '')));

-- ---------------------------------------------------------------------------
-- Supabase RPCs (no-op harm on plain Postgres if unused)
-- ---------------------------------------------------------------------------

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
      and a.draft = false
      and a.search_vector @@ q.tsq
      and (p_language is null or a.language = p_language)

    union all

    select
      a.id,
      0.28::real as rank,
      a.published_at
    from public.rubrics r
    cross join q
    inner join public.articles a on a.rubric_id = r.id
    where q.tsq::text <> ''
      and a.draft = false
      and to_tsvector('simple', coalesce(r.name, '')) @@ q.tsq
      and (p_language is null or a.language = p_language)

    union all

    select
      a.id,
      0.36::real as rank,
      a.published_at
    from public.authors au
    cross join q
    inner join public.article_authors aa on aa.author_id = au.id
    inner join public.articles a on a.id = aa.article_id
    where q.tsq::text <> ''
      and a.draft = false
      and to_tsvector('simple', coalesce(au.name, '')) @@ q.tsq
      and (p_language is null or a.language = p_language)

    union all

    select
      a.id,
      0.32::real as rank,
      a.published_at
    from public.tags t
    cross join q
    inner join public.article_tags atg on atg.tag_id = t.id
    inner join public.articles a on a.id = atg.article_id
    where q.tsq::text <> ''
      and a.draft = false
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
      case
        when a.year > 0 then a.year
        else extract(year from a.published_at at time zone 'UTC')::int
      end as pub_year
    from public.articles a
    where a.draft = false
      and (p_language is null or a.language = p_language)
  ) as t
  where pub_year > 0
  group by pub_year
  order by pub_year desc;
$$;

grant execute on function public.search_articles(text, text, integer, integer)
  to anon, authenticated;
grant execute on function public.get_archive_years(text)
  to anon, authenticated;

analyze public.articles;
analyze public.authors;
analyze public.tags;
analyze public.rubrics;
analyze public.article_authors;
analyze public.article_tags;

notify pgrst, 'reload schema';
