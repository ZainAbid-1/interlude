-- Removes Spotify from the database. Interlude uses Apple's catalog only.
--
-- PART 1: run now, BEFORE releasing app v6. Safe to run more than once and
-- safe while testers still have v5 installed:
--   1. Deletes the Spotify content older versions saved: Spotify-hosted
--      artist pictures and album covers (i.scdn.co) and Spotify ids.
--      Song names, scores, results and leaderboards are kept.
--   2. Adds neutral columns (artist_id, track_id) next to the old
--      spotify_* ones and copies every id across. v6 uses the new ones.
--   3. Keeps old and new columns in step on every insert, so v5 and v6
--      phones can share rooms, and strips any Spotify content v5 still sends.
--   4. Leaderboard: stops preferring Spotify-era pictures.
--   5. Drops the never-used profiles.spotify_user_id column.
--
-- PART 2 (bottom of the file, commented out): once every tester is on v6,
-- it deletes the old spotify_* columns for good.

-- 1 + 2. Clean up and copy ids into neutral columns ----------------------
alter table public.track_pools add column if not exists artist_id text;
alter table public.track_pool_tracks add column if not exists track_id text;

update public.track_pools
   set artist_image_url = null
 where artist_image_url ilike '%scdn.co%';

update public.track_pool_tracks
   set album_art_url = null
 where album_art_url ilike '%scdn.co%';

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'track_pools'
                and column_name = 'spotify_artist_id') then
    update public.track_pools set spotify_artist_id = ''
     where spotify_artist_id ~ '^[0-9A-Za-z]{22}$';
    update public.track_pools set artist_id = spotify_artist_id
     where artist_id is null;
    alter table public.track_pools alter column spotify_artist_id drop not null;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'track_pool_tracks'
                and column_name = 'spotify_track_id') then
    update public.track_pool_tracks set spotify_track_id = ''
     where spotify_track_id ~ '^[0-9A-Za-z]{22}$';
    update public.track_pool_tracks set track_id = spotify_track_id
     where track_id is null;
    alter table public.track_pool_tracks alter column spotify_track_id drop not null;
  end if;
end $$;

update public.track_pools set artist_id = '' where artist_id is null;
update public.track_pool_tracks set track_id = '' where track_id is null;
alter table public.track_pools alter column artist_id set not null;
alter table public.track_pool_tracks alter column track_id set not null;

create index if not exists track_pools_artist_idx on public.track_pools (artist_id);

-- 3. Keep v5 (old columns) and v6 (new columns) in step -----------------
create or replace function public.track_pools_compat()
returns trigger language plpgsql as $$
begin
  if coalesce(new.artist_id, '') = '' then new.artist_id := coalesce(new.spotify_artist_id, ''); end if;
  if new.artist_id ~ '^[0-9A-Za-z]{22}$' then new.artist_id := ''; end if;
  new.spotify_artist_id := new.artist_id;
  if new.artist_image_url ilike '%scdn.co%' then new.artist_image_url := null; end if;
  return new;
end $$;

create or replace function public.track_pool_tracks_compat()
returns trigger language plpgsql as $$
begin
  if coalesce(new.track_id, '') = '' then new.track_id := coalesce(new.spotify_track_id, ''); end if;
  if new.track_id ~ '^[0-9A-Za-z]{22}$' then new.track_id := ''; end if;
  new.spotify_track_id := new.track_id;
  if new.album_art_url ilike '%scdn.co%' then new.album_art_url := null; end if;
  return new;
end $$;

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'track_pools'
                and column_name = 'spotify_artist_id') then
    drop trigger if exists track_pools_compat on public.track_pools;
    create trigger track_pools_compat before insert or update on public.track_pools
      for each row execute function public.track_pools_compat();
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'track_pool_tracks'
                and column_name = 'spotify_track_id') then
    drop trigger if exists track_pool_tracks_compat on public.track_pool_tracks;
    create trigger track_pool_tracks_compat before insert or update on public.track_pool_tracks
      for each row execute function public.track_pool_tracks_compat();
  end if;
end $$;

-- 4. Leaderboard artist list without the Spotify preference --------------
create or replace function public.leaderboard_artists(
  p_period text default 'all',
  p_query text default null
)
returns table (
  artist_key text, artist_name text, artist_image_url text,
  matches int, my_matches int, my_best int
)
language sql stable security definer set search_path = public
as $$
  with m as (
    select public.lb_artist_key(tp.artist_name) as k,
           tp.artist_name, tp.artist_image_url,
           r.id as room_id, r.created_at, mr.player_id, mr.total_score
    from match_results mr
    join rooms r on r.id = mr.room_id and r.status = 'completed'
    join track_pools tp on tp.id = r.track_pool_id
    where auth.uid() is not null
      and (coalesce(p_period, 'all') <> 'week' or r.created_at >= now() - interval '7 days')
  ),
  a as (
    select m.k,
           count(distinct m.room_id)::int as matches,
           (count(*) filter (where m.player_id = auth.uid()))::int as my_matches,
           (max(m.total_score) filter (where m.player_id = auth.uid()))::int as my_best
    from m
    group by m.k
  ),
  look as (
    -- Name and photo from the newest list that has a photo.
    select distinct on (m.k) m.k, m.artist_name, m.artist_image_url
    from m
    order by m.k,
             (coalesce(m.artist_image_url, '') <> '') desc,
             m.created_at desc
  )
  select a.k, btrim(look.artist_name), look.artist_image_url, a.matches, a.my_matches, a.my_best
  from a
  join look on look.k = a.k
  where a.k <> ''
    and case
          when coalesce(btrim(p_query), '') = '' then a.my_matches > 0 or a.matches >= 3
          else strpos(a.k, public.lb_artist_key(p_query)) > 0
        end
  order by a.my_matches desc, a.matches desc, look.artist_name
  limit 40;
$$;

-- 5. Never-used column ----------------------------------------------------
alter table public.profiles drop column if exists spotify_user_id;

-- What is left (both counts should be 0):
select
  (select count(*) from public.track_pools
    where artist_image_url ilike '%scdn.co%' or artist_id ~ '^[0-9A-Za-z]{22}$') as spotify_pools_left,
  (select count(*) from public.track_pool_tracks
    where album_art_url ilike '%scdn.co%' or track_id ~ '^[0-9A-Za-z]{22}$') as spotify_tracks_left;

-- PART 2: only once EVERY tester has app v6 (v5 still writes these columns).
-- Remove the two dashes at the start of each line below, then run them.
-- drop trigger if exists track_pools_compat on public.track_pools;
-- drop trigger if exists track_pool_tracks_compat on public.track_pool_tracks;
-- drop function if exists public.track_pools_compat();
-- drop function if exists public.track_pool_tracks_compat();
-- alter table public.track_pools drop column if exists spotify_artist_id;
-- alter table public.track_pool_tracks drop column if exists spotify_track_id;
