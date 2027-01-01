-- 0068 · Events and their guests (Chiranvi Panel → Events). Safe to run again.

-- A. Events: one row per event
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  guest_limit integer not null check (guest_limit > 0),
  starts_at timestamptz not null,
  place text not null,
  price_paise integer not null default 0 check (price_paise >= 0),
  activities text[] not null default '{}',
  has_farm_tour boolean not null default false,
  has_food boolean not null default false,
  rules text not null default '',
  created_by text default public.current_mobile(),
  created_at timestamptz not null default now()
);

-- B. Guests: each one belongs to an event
create table if not exists public.event_guests (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  phone text not null check (phone ~ '^\d{10}$'),
  address text not null default '',
  people_count integer not null default 1 check (people_count > 0),
  payment_status text not null default 'Pending' check (payment_status in ('Pending', 'Paid')),
  created_at timestamptz not null default now()
);

create index if not exists event_guests_event_id_idx on public.event_guests (event_id);

-- C. Security: only staff with Events permission
alter table public.events enable row level security;
alter table public.event_guests enable row level security;

revoke all on public.events, public.event_guests from anon, authenticated;
grant select, insert, update on public.events, public.event_guests to authenticated;

drop policy if exists "Staff read events" on public.events;
create policy "Staff read events" on public.events for select
  using ((select public.has_permission('events', 'view')));
drop policy if exists "Staff add events" on public.events;
create policy "Staff add events" on public.events for insert
  with check ((select public.has_permission('events', 'create')));
drop policy if exists "Staff edit events" on public.events;
create policy "Staff edit events" on public.events for update
  using ((select public.has_permission('events', 'edit')))
  with check ((select public.has_permission('events', 'edit')));

drop policy if exists "Staff read guests" on public.event_guests;
create policy "Staff read guests" on public.event_guests for select
  using ((select public.has_permission('events', 'view')));
drop policy if exists "Staff add guests" on public.event_guests;
create policy "Staff add guests" on public.event_guests for insert
  with check ((select public.has_permission('events', 'create')));
drop policy if exists "Staff edit guests" on public.event_guests;
create policy "Staff edit guests" on public.event_guests for update
  using ((select public.has_permission('events', 'edit')))
  with check ((select public.has_permission('events', 'edit')));