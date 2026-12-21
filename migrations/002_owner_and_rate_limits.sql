alter table sessions add column if not exists owner_key text;

create index if not exists sessions_owner_key on sessions (owner_key);

create table if not exists rate_limits (
  bucket text primary key,
  window_start timestamptz not null,
  hits integer not null default 0
);
