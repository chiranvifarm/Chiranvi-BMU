-- =====================================================================================================
-- LOCAL DEMO ONLY. Never run this on Supabase.
--   The pieces a Supabase project already has before our migrations run: its roles, the auth schema with the
--   logins, auth.uid() / auth.jwt(), and the default table permissions. Run once, on the empty local database.
--   (The authenticator's password is set by scripts/demo/start.mjs.)
-- =====================================================================================================

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role supabase_admin nologin;
create role supabase_auth_admin nologin;
create role authenticator login noinherit;
grant anon, authenticated, service_role to authenticator;

create schema auth;
create schema extensions;
create schema local_demo;
grant usage on schema public, auth, extensions to anon, authenticated, service_role;
create extension pgcrypto schema extensions;

-- As on Supabase: new tables are open to these roles until a migration takes that away (see 0013)
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  phone text unique,                                  -- '915000000001', as Supabase keeps it
  phone_change text,                                  -- a new number waiting for its OTP
  email text,
  encrypted_password text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_sign_in_at timestamptz
);

-- The local login server's sessions (scripts/demo/local-login-server.mjs)
create table local_demo.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  refresh_token text not null unique,
  amr jsonb not null                                  -- how they logged in, and when
);

-- Which migration files have run here
create table local_demo.migrations (
  file text primary key,
  checksum text not null,
  ran_at timestamptz not null default now()
);

create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select auth.jwt() ->> 'role'
$$;
