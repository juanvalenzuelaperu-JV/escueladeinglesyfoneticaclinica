create table public.pixabay_search_cache (
  cache_key text primary key,
  query text not null,
  filters jsonb not null default '{}'::jsonb,
  results jsonb not null,
  total_hits integer not null default 0 check (total_hits >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index pixabay_search_cache_expires_at_idx
  on public.pixabay_search_cache (expires_at);

alter table public.pixabay_search_cache enable row level security;
revoke all on table public.pixabay_search_cache from anon, authenticated;
grant all on table public.pixabay_search_cache to service_role;

create table public.pixabay_imports (
  id uuid primary key default gen_random_uuid(),
  pixabay_image_id bigint not null,
  storage_path text not null unique,
  public_url text not null,
  source_page_url text not null,
  source_image_url text not null,
  tags text not null default '',
  pixabay_user text,
  imported_by uuid references auth.users(id) on delete set null,
  imported_email text not null,
  created_at timestamptz not null default now()
);

create index pixabay_imports_created_at_idx
  on public.pixabay_imports (created_at desc);

alter table public.pixabay_imports enable row level security;
revoke all on table public.pixabay_imports from anon, authenticated;
grant all on table public.pixabay_imports to service_role;
