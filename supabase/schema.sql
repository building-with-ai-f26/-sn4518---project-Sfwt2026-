-- FlexWeek: per-user key/value storage for Supabase.
--
-- NOT YET APPLIED. Running this changes a database, so the user has to approve
-- it first (AGENTS.md, "Ask me first"). Paste it into the Supabase SQL editor.
--
-- One row = one localStorage entry the app saves today (profile, base week,
-- this week's workouts, history). The app's stores already go through a
-- getItem/setItem/removeItem object, so docs/app/cloudstore.js can map each
-- key to a row here without changing the stores themselves.

create table if not exists public.user_data (
  user_id    uuid        not null default auth.uid()
                         references auth.users (id) on delete cascade,
  key        text        not null check (char_length(key) between 1 and 200),
  value      jsonb       not null,
  updated_at timestamptz not null default now(),
  -- The primary key also serves as the index for "load all of my rows".
  primary key (user_id, key)
);

comment on table public.user_data is
  'FlexWeek per-user storage: one row per former localStorage key.';

-- Keep updated_at current on every change.
create or replace function public.user_data_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_data_touch on public.user_data;
create trigger user_data_touch
  before update on public.user_data
  for each row execute function public.user_data_touch();

-- Row Level Security: a signed-in user sees and changes only their own rows.
-- Visitors who are not signed in (the anon role) get nothing.
-- (select auth.uid()) is evaluated once per query instead of once per row.
alter table public.user_data enable row level security;

drop policy if exists "user_data: read own"   on public.user_data;
drop policy if exists "user_data: insert own" on public.user_data;
drop policy if exists "user_data: update own" on public.user_data;
drop policy if exists "user_data: delete own" on public.user_data;

create policy "user_data: read own" on public.user_data
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "user_data: insert own" on public.user_data
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "user_data: update own" on public.user_data
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "user_data: delete own" on public.user_data
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Table privileges: signed-in users only; anon gets no access at all.
revoke all on public.user_data from anon, authenticated;
grant select, insert, update, delete on public.user_data to authenticated;
