create table if not exists sessions (
  id text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists leads (
  id text primary key,
  email text not null,
  completed_at timestamptz not null,
  doc jsonb not null,
  deduped boolean not null default false,
  auto_accept boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists leads_email_completed_at on leads (email, completed_at);

create table if not exists escape_marks (
  session_id text primary key,
  used_at timestamptz not null default now()
);
