-- Desk-scoped org verification. Coverage only moves when checkable or confirmed.

create table if not exists expertise_verifications (
  user_id uuid not null references auth.users (id) on delete cascade,
  organization text not null,
  desk text not null default '',
  status text not null check (status in ('confirmed', 'rejected')),
  reason text,
  actor_id uuid,
  updated_at timestamptz not null default now(),
  primary key (user_id, organization, desk)
);

alter table expertise_verifications enable row level security;

alter table solves add column if not exists expertise_status text not null default 'unverified';

alter table cases add column if not exists desk_classified_at timestamptz;

create index if not exists idx_expertise_verifications_status
  on expertise_verifications (status);
