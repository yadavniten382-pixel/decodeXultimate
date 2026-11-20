create type public.transaction_type as enum ('lent', 'borrowed');
create type public.reminder_status as enum ('pending', 'sent', 'dismissed', 'completed');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) > 0),
  phone text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) > 0),
  phone text,
  address text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint people_id_user_id_unique unique (id, user_id)
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  person_id uuid not null,
  transaction_type public.transaction_type not null,
  amount numeric(12, 2) not null check (amount > 0),
  description text not null check (char_length(btrim(description)) > 0),
  transaction_date date not null default current_date,
  due_date date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transactions_person_owner_fk
    foreign key (person_id, user_id)
    references public.people (id, user_id)
    on delete cascade,
  constraint transactions_id_user_id_unique unique (id, user_id),
  constraint transactions_id_user_person_unique unique (id, user_id, person_id),
  constraint transactions_due_date_check
    check (due_date is null or due_date >= transaction_date)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  transaction_id uuid not null,
  payment_amount numeric(12, 2) not null check (payment_amount > 0),
  payment_date date not null default current_date,
  payment_method text not null check (char_length(btrim(payment_method)) > 0),
  notes text,
  created_at timestamptz not null default now(),
  constraint payments_transaction_owner_fk
    foreign key (transaction_id, user_id)
    references public.transactions (id, user_id)
    on delete cascade
);

create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  person_id uuid not null,
  transaction_id uuid,
  reminder_date date not null,
  message text,
  status public.reminder_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reminders_person_owner_fk
    foreign key (person_id, user_id)
    references public.people (id, user_id)
    on delete cascade,
  constraint reminders_transaction_person_owner_fk
    foreign key (transaction_id, user_id, person_id)
    references public.transactions (id, user_id, person_id)
    on delete cascade
);

create table public.user_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  currency text not null default 'NPR'
    check (currency ~ '^[A-Z]{3}$'),
  language text not null default 'en'
    check (language ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index people_user_created_idx on public.people (user_id, created_at desc);
create index transactions_user_date_idx on public.transactions (user_id, transaction_date desc);
create index transactions_person_idx on public.transactions (person_id, user_id);
create index transactions_user_due_idx on public.transactions (user_id, due_date)
  where due_date is not null;
create index payments_transaction_idx on public.payments (transaction_id, user_id);
create index payments_user_date_idx on public.payments (user_id, payment_date desc);
create index reminders_user_date_idx on public.reminders (user_id, reminder_date);
create index reminders_person_idx on public.reminders (person_id, user_id);
create index reminders_transaction_idx on public.reminders (transaction_id, user_id)
  where transaction_id is not null;

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger people_set_updated_at
  before update on public.people
  for each row execute function public.set_updated_at();
create trigger transactions_set_updated_at
  before update on public.transactions
  for each row execute function public.set_updated_at();
create trigger reminders_set_updated_at
  before update on public.reminders
  for each row execute function public.set_updated_at();
create trigger user_settings_set_updated_at
  before update on public.user_settings
  for each row execute function public.set_updated_at();

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  supplied_name text;
  supplied_phone text;
begin
  supplied_name := nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'full_name'), '');
  supplied_phone := nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'phone'), '');

  insert into public.profiles (id, full_name, phone)
  values (
    new.id,
    coalesce(supplied_name, nullif(pg_catalog.split_part(coalesce(new.email, ''), '@', 1), ''), 'LEN_DEN user'),
    supplied_phone
  )
  on conflict (id) do nothing;

  insert into public.user_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.people enable row level security;
alter table public.transactions enable row level security;
alter table public.payments enable row level security;
alter table public.reminders enable row level security;
alter table public.user_settings enable row level security;

create policy profiles_select_own
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_insert_own
  on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy profiles_update_own
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy people_select_own
  on public.people for select to authenticated
  using (user_id = (select auth.uid()));
create policy people_insert_own
  on public.people for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy people_update_own
  on public.people for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy people_delete_own
  on public.people for delete to authenticated
  using (user_id = (select auth.uid()));

create policy transactions_select_own
  on public.transactions for select to authenticated
  using (user_id = (select auth.uid()));
create policy transactions_insert_own
  on public.transactions for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy transactions_update_own
  on public.transactions for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy transactions_delete_own
  on public.transactions for delete to authenticated
  using (user_id = (select auth.uid()));

create policy payments_select_own
  on public.payments for select to authenticated
  using (user_id = (select auth.uid()));
create policy payments_insert_own
  on public.payments for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy payments_update_own
  on public.payments for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy payments_delete_own
  on public.payments for delete to authenticated
  using (user_id = (select auth.uid()));

create policy reminders_select_own
  on public.reminders for select to authenticated
  using (user_id = (select auth.uid()));
create policy reminders_insert_own
  on public.reminders for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy reminders_update_own
  on public.reminders for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy reminders_delete_own
  on public.reminders for delete to authenticated
  using (user_id = (select auth.uid()));

create policy user_settings_select_own
  on public.user_settings for select to authenticated
  using (user_id = (select auth.uid()));
create policy user_settings_insert_own
  on public.user_settings for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy user_settings_update_own
  on public.user_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy user_settings_delete_own
  on public.user_settings for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.profiles, public.people, public.transactions, public.payments,
  public.reminders, public.user_settings from anon;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.people, public.transactions,
  public.payments, public.reminders, public.user_settings to authenticated;
grant usage on type public.transaction_type, public.reminder_status to authenticated;
