-- Professional desk: domain/discipline, expert opinions, watches, profile expertise.

alter table cases add column if not exists discipline text;
alter table cases add column if not exists domain_secondary text;

alter table solves add column if not exists stance text not null default 'context';
alter table solves add column if not exists affiliation_title text;
alter table solves add column if not exists affiliation_org text;
alter table solves add column if not exists years_experience int;
alter table solves add column if not exists profile_url text;
alter table solves add column if not exists capacity text not null default 'personal';

create table if not exists case_watches (
  case_id uuid not null references cases (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (case_id, user_id)
);

alter table case_watches enable row level security;

drop policy if exists "Users manage own watches" on case_watches;
create policy "Users manage own watches"
  on case_watches for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Anyone can read watches" on case_watches;
create policy "Anyone can read watches"
  on case_watches for select
  using (true);

alter table profiles add column if not exists organization text;
alter table profiles add column if not exists title text;
alter table profiles add column if not exists years_experience int;
alter table profiles add column if not exists expertise_domain text;
alter table profiles add column if not exists public_profile_url text;

create index if not exists idx_cases_domain on cases (domain);
create index if not exists idx_cases_domain_secondary on cases (domain_secondary);
create index if not exists idx_cases_discipline on cases (discipline);
